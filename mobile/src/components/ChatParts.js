// Pieces of the chat screen: message bubble (swipe-reply, reactions, ticks, voice), separators, menus, modals.
import { Ionicons } from "@expo/vector-icons";
import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { File, Paths } from "expo-file-system";
import { memo, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, FlatList, Image, Modal, PanResponder, Pressable, ScrollView, Text, View } from "react-native";
import { api } from "../api";
import { haptic } from "../sounds";
import { useTheme } from "../theme";
import { timeOfDay } from "../utils";
import { FormattedText, LinkPreviewCard } from "./ChatText";
import { Avatar, Button } from "./ui";

const MEDIA_HEADERS = { "ngrok-skip-browser-warning": "1" };
const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

// Only one voice message plays at a time.
let stopCurrentVoice = null;

function releasePlayer(player) {
  if (!player) return;
  try {
    player.pause();
  } catch {}
  try {
    player.remove();
  } catch {}
  try {
    player.release?.();
  } catch {}
}

async function resolveVoiceSource(uri, forceRedownload = false) {
  if (!uri || uri.startsWith("file://")) return uri;
  try {
    const filename = (uri.split("/").pop() || "voice.m4a").replace(/[^a-zA-Z0-9._-]/g, "_");
    const target = new File(Paths.cache, `voice_${filename}`);
    if (forceRedownload && target.exists) {
      try {
        target.delete();
      } catch {}
    }
    if (!target.exists || !target.size) {
      await File.downloadFileAsync(uri, target, { headers: MEDIA_HEADERS, idempotent: true });
    }
    if (target.exists && target.size > 0) return target.uri;
  } catch {}
  return { uri, headers: MEDIA_HEADERS };
}

function formatMMSS(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function VoiceMessage({ uri, durationSec = 0, color }) {
  const playerRef = useRef(null);
  const subRef = useRef(null);
  const [loading, setLoading] = useState(false);
  const [state, setState] = useState({ playing: false, currentTime: 0, duration: 0, didJustFinish: false, error: null });

  const stopSelf = () => {
    try {
      playerRef.current?.pause();
    } catch {}
    setState((s) => ({ ...s, playing: false }));
  };

  const cleanup = () => {
    if (stopCurrentVoice === stopSelf) stopCurrentVoice = null;
    subRef.current?.remove?.();
    subRef.current = null;
    releasePlayer(playerRef.current);
    playerRef.current = null;
  };

  useEffect(() => cleanup, [uri]);

  const toggle = async () => {
    if (loading) return;
    if (state.playing && playerRef.current) {
      playerRef.current.pause();
      setState((s) => ({ ...s, playing: false }));
      return;
    }

    if (stopCurrentVoice && stopCurrentVoice !== stopSelf) stopCurrentVoice();
    stopCurrentVoice = stopSelf;

    try {
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
        shouldRouteThroughEarpiece: false,
        interruptionMode: "doNotMix",
      });
    } catch {}

    if (playerRef.current && !state.error) {
      if (state.didJustFinish || (state.duration && state.currentTime >= state.duration - 0.2)) {
        await playerRef.current.seekTo(0).catch(() => {});
      }
      playerRef.current.volume = 1;
      playerRef.current.play();
      setState((s) => ({ ...s, playing: true, didJustFinish: false }));
      return;
    }

    setLoading(true);
    try {
      const hadError = !!state.error;
      cleanup();
      const source = await resolveVoiceSource(uri, hadError);
      const player = createAudioPlayer(source, { updateInterval: 200 });
      playerRef.current = player;
      subRef.current = player.addListener("playbackStatusUpdate", (st) => {
        setState({
          playing: !!st.playing,
          currentTime: st.currentTime || 0,
          duration: st.duration || 0,
          didJustFinish: !!st.didJustFinish,
          error: st.error || null,
        });
      });
      player.volume = 1;
      player.play();
      setState((s) => ({ ...s, playing: true, didJustFinish: false, error: null }));
    } catch {
      cleanup();
      setState((s) => ({ ...s, playing: false, error: "load_failed" }));
    } finally {
      setLoading(false);
    }
  };

  const totalDuration = state.duration > 0 ? state.duration : durationSec || 0;
  const activeTime = state.didJustFinish ? 0 : state.currentTime;
  const progress = totalDuration ? Math.min(1, activeTime / totalDuration) : 0;
  const isPlayingOrPausedMid = !state.didJustFinish && (state.playing || activeTime > 0.2);
  const label = isPlayingOrPausedMid
    ? totalDuration
      ? `${formatMMSS(activeTime)} / ${formatMMSS(totalDuration)}`
      : formatMMSS(activeTime)
    : formatMMSS(totalDuration);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", width: 220 }}>
      <Pressable onPress={toggle} hitSlop={8} style={{ width: 38, height: 38, alignItems: "center", justifyContent: "center" }}>
        {loading ? (
          <ActivityIndicator size="small" color={color} />
        ) : (
          <Ionicons name={state.playing ? "pause-circle" : "play-circle"} size={38} color={color} />
        )}
      </Pressable>
      <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: color + "44", marginHorizontal: 8 }}>
        <View style={{ width: `${progress * 100}%`, height: 4, borderRadius: 2, backgroundColor: color }} />
      </View>
      <Text style={{ color, fontSize: 12, fontVariant: ["tabular-nums"] }}>{label}</Text>
    </View>
  );
}

export function StatusTick({ status, color, seenColor = "#8FD3FF", dangerColor = "#FF6B6B" }) {
  if (status === "sending") return <Ionicons name="time-outline" size={12} color={color} style={{ marginLeft: 4 }} />;
  if (status === "failed") return <Ionicons name="alert-circle" size={13} color={dangerColor} style={{ marginLeft: 4 }} />;
  if (status === "seen") return <Text style={{ color: seenColor, fontSize: 11, marginLeft: 4 }}>✓✓</Text>;
  if (status === "delivered") return <Text style={{ color, fontSize: 11, marginLeft: 4 }}>✓✓</Text>;
  return <Text style={{ color, fontSize: 11, marginLeft: 4 }}>✓</Text>;
}

export const DateSeparator = memo(function DateSeparator({ label }) {
  const { c } = useTheme();
  return (
    <View style={{ alignItems: "center", marginVertical: 10 }}>
      <View style={{ backgroundColor: c.card, borderWidth: 1, borderColor: c.border, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12 }}>
        <Text style={{ color: c.subtext, fontSize: 12, fontWeight: "600" }}>{label}</Text>
      </View>
    </View>
  );
});

export const UnreadDivider = memo(function UnreadDivider({ count }) {
  const { c } = useTheme();
  return (
    <View style={{ alignItems: "center", marginVertical: 10, paddingVertical: 5, backgroundColor: c.card }}>
      <Text style={{ color: c.primary, fontSize: 12, fontWeight: "700" }}>
        {count} unread {count === 1 ? "message" : "messages"}
      </Text>
    </View>
  );
});

export const MessageBubble = memo(function MessageBubble({
  message,
  mine,
  status,
  selected,
  selectionMode,
  highlighted,
  searchQuery,
  onOpenImage,
  onRetry,
  onSwipeReply,
  onLongPress,
  onToggleSelect,
  onPressQuote,
  onPressReaction,
}) {
  const { c } = useTheme();
  const textColor = mine ? c.onBubbleMine : c.text;
  const subColor = mine ? "#C9D4E6" : c.subtext;
  const linkColor = mine ? "#9EC5F8" : c.primary;
  const failed = mine && status === "failed";
  const deleted = !!message.deleted_for_everyone;

  const translateX = useRef(new Animated.Value(0)).current;
  const triggered = useRef(false);
  const latestRef = useRef({ selectionMode, deleted, message, onSwipeReply });
  latestRef.current = { selectionMode, deleted, message, onSwipeReply };

  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => !latestRef.current.selectionMode && !latestRef.current.deleted && g.dx > 14 && Math.abs(g.dy) < 16,
      onPanResponderMove: (_, g) => {
        const dx = Math.max(0, Math.min(68, g.dx));
        translateX.setValue(dx);
        if (dx >= 48 && !triggered.current) {
          triggered.current = true;
          haptic("light");
        }
      },
      onPanResponderRelease: (_, g) => {
        if (g.dx >= 48 && !latestRef.current.deleted) latestRef.current.onSwipeReply?.(latestRef.current.message);
        triggered.current = false;
        Animated.spring(translateX, { toValue: 0, useNativeDriver: true, bounciness: 6 }).start();
      },
      onPanResponderTerminate: () => {
        triggered.current = false;
        Animated.spring(translateX, { toValue: 0, useNativeDriver: true }).start();
      },
    })
  ).current;

  const handlePress = () => {
    if (selectionMode) {
      onToggleSelect?.(message);
      return;
    }
    if (failed) onRetry?.(message);
  };

  return (
    <View
      style={{
        backgroundColor: selected ? c.primary + "26" : highlighted ? "#FDE04744" : "transparent",
        paddingVertical: 1,
      }}
    >
      <Animated.View style={{ transform: [{ translateX }] }} {...pan.panHandlers}>
        <Pressable
          onPress={handlePress}
          onLongPress={() => {
            haptic("medium");
            onLongPress?.(message);
          }}
          delayLongPress={260}
          style={{
            alignSelf: mine ? "flex-end" : "flex-start",
            maxWidth: "82%",
            marginVertical: 2,
            marginHorizontal: 10,
            padding: message.image && !deleted ? 5 : 10,
            paddingBottom: 6,
            borderRadius: 16,
            borderBottomRightRadius: mine ? 4 : 16,
            borderBottomLeftRadius: mine ? 16 : 4,
            backgroundColor: mine ? c.bubbleMine : c.bubbleTheirs,
            opacity: status === "sending" ? 0.85 : 1,
          }}
        >
          {message.forwarded && !deleted && (
            <Text style={{ color: subColor, fontSize: 11, fontStyle: "italic", marginBottom: 3 }}>↪ Forwarded</Text>
          )}

          {!!message.reply_preview && !deleted && (
            <Pressable
              onPress={() => onPressQuote?.(message.reply_preview.id)}
              style={{
                backgroundColor: mine ? "rgba(0,0,0,0.2)" : c.input,
                borderLeftWidth: 3,
                borderLeftColor: mine ? "#8FD3FF" : c.primary,
                borderRadius: 8,
                paddingHorizontal: 8,
                paddingVertical: 5,
                marginBottom: 6,
              }}
            >
              <Text numberOfLines={1} style={{ color: mine ? "#9EC5F8" : c.primary, fontSize: 12, fontWeight: "700" }}>
                {message.reply_preview.sender_name}
              </Text>
              <Text numberOfLines={2} style={{ color: subColor, fontSize: 12, marginTop: 1 }}>
                {message.reply_preview.preview}
              </Text>
            </Pressable>
          )}

          {deleted ? (
            <Text style={{ color: subColor, fontStyle: "italic", fontSize: 15 }}>🚫 This message was deleted</Text>
          ) : (
            <>
              {!!message.image && (
                <Pressable onPress={() => (selectionMode ? onToggleSelect?.(message) : onOpenImage(message.image))}>
                  <Image source={{ uri: message.image, headers: MEDIA_HEADERS }} style={{ width: 220, height: 220, borderRadius: 12, backgroundColor: c.input }} />
                </Pressable>
              )}
              {!!message.audio && <VoiceMessage uri={message.audio} durationSec={message.audio_duration} color={textColor} />}
              {!!message.text && (
                <View style={{ paddingHorizontal: message.image ? 5 : 0, paddingTop: message.image ? 5 : 0 }}>
                  <FormattedText text={message.text} color={textColor} linkColor={linkColor} searchQuery={searchQuery} />
                  <LinkPreviewCard text={message.text} mine={mine} />
                </View>
              )}
            </>
          )}

          <View style={{ flexDirection: "row", alignItems: "center", alignSelf: "flex-end", marginTop: 4, marginRight: message.image ? 5 : 0 }}>
            {failed && <Text style={{ color: "#FFB4B4", fontSize: 11, marginRight: 6 }}>Tap to retry</Text>}
            {!!message.pinned_at && !deleted && <Ionicons name="pin" size={11} color={subColor} style={{ marginRight: 4 }} />}
            {!!message.is_starred && !deleted && <Ionicons name="star" size={11} color="#FACC15" style={{ marginRight: 4 }} />}
            {!!message.edited_at && !deleted && <Text style={{ color: subColor, fontSize: 11, marginRight: 5 }}>edited</Text>}
            <Text style={{ color: subColor, fontSize: 11 }}>{timeOfDay(message.created_at)}</Text>
            {mine && <StatusTick status={status} color={subColor} />}
          </View>
        </Pressable>

        {!deleted && !!message.reactions?.length && (
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignSelf: mine ? "flex-end" : "flex-start",
              marginHorizontal: 14,
              marginTop: -6,
              marginBottom: 4,
              gap: 4,
            }}
          >
            {message.reactions.map((r) => (
              <Pressable
                key={r.emoji}
                onPress={() => {
                  haptic("light");
                  onPressReaction?.(message, r.emoji);
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  paddingHorizontal: 7,
                  paddingVertical: 2,
                  borderRadius: 12,
                  backgroundColor: r.mine ? c.primary + "22" : c.card,
                  borderWidth: 1,
                  borderColor: r.mine ? c.primary : c.border,
                }}
              >
                <Text style={{ fontSize: 13 }}>{r.emoji}</Text>
                {r.count > 1 && <Text style={{ color: c.text, fontSize: 11, marginLeft: 3, fontWeight: "600" }}>{r.count}</Text>}
              </Pressable>
            ))}
          </View>
        )}
      </Animated.View>
    </View>
  );
});

export function MessageActionModal({ message, mine, onClose, onAction, onReact }) {
  const { c } = useTheme();
  if (!message) return null;
  const deleted = !!message.deleted_for_everyone;
  const isConfirmed = message.id != null;
  const ageMin = (Date.now() - new Date(message.created_at).getTime()) / 60000;
  const canEdit = mine && isConfirmed && !deleted && !!message.text && ageMin <= 15;

  const actions = [
    !deleted && isConfirmed && { id: "reply", icon: "arrow-undo-outline", label: "Reply" },
    !deleted && !!message.text && { id: "copy", icon: "copy-outline", label: "Copy" },
    !deleted && isConfirmed && { id: "forward", icon: "arrow-redo-outline", label: "Forward" },
    canEdit && { id: "edit", icon: "create-outline", label: "Edit" },
    !deleted && isConfirmed && { id: "star", icon: message.is_starred ? "star" : "star-outline", label: message.is_starred ? "Unstar" : "Star" },
    !deleted && isConfirmed && { id: "pin", icon: "pin-outline", label: message.pinned_at ? "Unpin" : "Pin" },
    isConfirmed && { id: "select", icon: "checkmark-circle-outline", label: "Select multiple" },
    isConfirmed && { id: "info", icon: "information-circle-outline", label: "Message info" },
    !mine && isConfirmed && { id: "report", icon: "flag-outline", label: "Report", danger: true },
    isConfirmed && { id: "delete_me", icon: "trash-outline", label: "Delete for me", danger: true },
    mine && isConfirmed && !deleted && { id: "delete_all", icon: "trash", label: "Delete for everyone", danger: true },
  ].filter(Boolean);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" }}>
        <Pressable onPress={(e) => e.stopPropagation()} style={{ backgroundColor: c.card, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, paddingBottom: 28 }}>
          {!deleted && isConfirmed && (
            <View style={{ flexDirection: "row", justifyContent: "space-around", paddingBottom: 14, marginBottom: 8, borderBottomWidth: 1, borderBottomColor: c.border }}>
              {QUICK_REACTIONS.map((emoji) => (
                <Pressable
                  key={emoji}
                  onPress={() => {
                    haptic("light");
                    onReact(message, emoji);
                    onClose();
                  }}
                  style={{ padding: 6 }}
                >
                  <Text style={{ fontSize: 28 }}>{emoji}</Text>
                </Pressable>
              ))}
            </View>
          )}
          <ScrollView style={{ maxHeight: 360 }}>
            {actions.map((a) => (
              <Pressable
                key={a.id}
                onPress={() => {
                  onClose();
                  onAction(a.id, message);
                }}
                android_ripple={{ color: c.border }}
                style={{ flexDirection: "row", alignItems: "center", paddingVertical: 13, paddingHorizontal: 6 }}
              >
                <Ionicons name={a.icon} size={22} color={a.danger ? c.danger : c.text} />
                <Text style={{ color: a.danger ? c.danger : c.text, fontSize: 16, marginLeft: 14, fontWeight: "500" }}>{a.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export function MessageInfoModal({ message, onClose }) {
  const { c } = useTheme();
  if (!message) return null;
  const fmt = (iso) => (iso ? new Date(iso).toLocaleString() : "—");
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", padding: 26 }}>
        <View style={{ backgroundColor: c.card, borderRadius: 16, padding: 18 }}>
          <Text style={{ color: c.text, fontSize: 18, fontWeight: "700", marginBottom: 12 }}>Message info</Text>
          <Text style={{ color: c.subtext, fontSize: 13 }}>Sent</Text>
          <Text style={{ color: c.text, fontSize: 15, marginBottom: 10 }}>{fmt(message.created_at)}</Text>
          <Text style={{ color: c.subtext, fontSize: 13 }}>Delivered</Text>
          <Text style={{ color: c.text, fontSize: 15, marginBottom: 10 }}>{fmt(message.delivered_at)}</Text>
          <Text style={{ color: c.subtext, fontSize: 13 }}>Seen</Text>
          <Text style={{ color: c.text, fontSize: 15, marginBottom: 10 }}>{fmt(message.read_at)}</Text>
          {!!message.edited_at && (
            <>
              <Text style={{ color: c.subtext, fontSize: 13 }}>Edited</Text>
              <Text style={{ color: c.text, fontSize: 15, marginBottom: 10 }}>{fmt(message.edited_at)}</Text>
            </>
          )}
          <Button title="Close" kind="secondary" onPress={onClose} style={{ marginTop: 6 }} />
        </View>
      </Pressable>
    </Modal>
  );
}

export function ForwardModal({ visible, messageIds, onClose, onDone }) {
  const { c } = useTheme();
  const [chats, setChats] = useState([]);
  const [picked, setPicked] = useState([]);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setPicked([]);
    api("/conversations/").then(setChats).catch(() => {});
  }, [visible]);

  const toggle = (id) => setPicked((old) => (old.includes(id) ? old.filter((x) => x !== id) : [...old, id]));

  const send = async () => {
    if (!picked.length) return;
    setSending(true);
    try {
      await api("/messages/forward/", { method: "POST", body: { message_ids: messageIds, conversation_ids: picked } });
      onDone?.();
      onClose();
    } catch {}
    setSending(false);
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: 48 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 14, backgroundColor: c.card, borderBottomWidth: 1, borderBottomColor: c.border }}>
          <Text style={{ color: c.text, fontSize: 18, fontWeight: "700" }}>Forward to…</Text>
          <Pressable onPress={onClose} hitSlop={10}>
            <Ionicons name="close" size={26} color={c.text} />
          </Pressable>
        </View>
        <FlatList
          data={chats}
          keyExtractor={(item) => String(item.id)}
          renderItem={({ item }) => {
            const on = picked.includes(item.id);
            return (
              <Pressable
                onPress={() => toggle(item.id)}
                style={{ flexDirection: "row", alignItems: "center", padding: 14, backgroundColor: on ? c.primary + "18" : c.card, borderBottomWidth: 1, borderBottomColor: c.border }}
              >
                <Avatar uri={item.other.avatar} name={item.other.name} size={44} />
                <Text style={{ flex: 1, color: c.text, fontSize: 16, fontWeight: "600", marginLeft: 12 }}>{item.other.name}</Text>
                <Ionicons name={on ? "checkmark-circle" : "ellipse-outline"} size={24} color={on ? c.primary : c.subtext} />
              </Pressable>
            );
          }}
        />
        <View style={{ padding: 14, backgroundColor: c.card, borderTopWidth: 1, borderTopColor: c.border }}>
          <Button title={picked.length ? `Forward (${picked.length})` : "Select a chat"} onPress={send} loading={sending} />
        </View>
      </View>
    </Modal>
  );
}

const EMOJIS = "😀 😁 😂 🤣 😊 😍 😘 😎 🥰 😉 🙂 🤗 🤔 😏 😢 😭 😡 😴 🥳 🤩 😇 😜 🙈 🙏 👍 👎 👏 🙌 💪 👋 ✌️ 🤞 ❤️ 💕 💖 💔 🔥 ✨ 🎉 🌹 ☕ 🍕 🍷 🎶 🌙 ☀️ 🌈 😅 😬 😳 🥺 😋 😆 🤭 😌 😐 🙄 😮 🤝 💋 🎁 🌸".split(" ");

export function EmojiPanel({ onPick }) {
  const { c } = useTheme();
  return (
    <FlatList
      data={EMOJIS}
      numColumns={8}
      keyExtractor={(e) => e}
      style={{ height: 230, backgroundColor: c.card, borderTopWidth: 1, borderTopColor: c.border }}
      renderItem={({ item }) => (
        <Pressable onPress={() => onPick(item)} style={{ flex: 1 / 8, alignItems: "center", paddingVertical: 8 }}>
          <Text style={{ fontSize: 26 }}>{item}</Text>
        </Pressable>
      )}
    />
  );
}
