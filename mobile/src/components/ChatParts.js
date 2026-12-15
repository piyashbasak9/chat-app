// Pieces of the chat screen: message bubble, voice message player, emoji panel.
import { Ionicons } from "@expo/vector-icons";
import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { File, Paths } from "expo-file-system";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Image, Pressable, Text, View } from "react-native";
import { useTheme } from "../theme";
import { timeOfDay } from "../utils";

const MEDIA_HEADERS = { "ngrok-skip-browser-warning": "1" };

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

// Download once into app cache (with ngrok header) so voice messages always play reliably without streaming stalls.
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

function VoiceMessage({ uri, color }) {
  const playerRef = useRef(null);
  const subRef = useRef(null);
  const [loading, setLoading] = useState(false);
  const [state, setState] = useState({ playing: false, currentTime: 0, duration: 0, didJustFinish: false, error: null });

  const cleanup = () => {
    if (stopCurrentVoice === stopSelf) stopCurrentVoice = null;
    subRef.current?.remove?.();
    subRef.current = null;
    releasePlayer(playerRef.current);
    playerRef.current = null;
  };

  useEffect(() => cleanup, [uri]);

  const stopSelf = () => {
    try {
      playerRef.current?.pause();
    } catch {}
    setState((s) => ({ ...s, playing: false }));
  };

  const toggle = async () => {
    if (loading) return;
    if (state.playing && playerRef.current) {
      playerRef.current.pause();
      setState((s) => ({ ...s, playing: false }));
      return;
    }

    if (stopCurrentVoice && stopCurrentVoice !== stopSelf) stopCurrentVoice();
    stopCurrentVoice = stopSelf;

    // Actively playing a voice message must always play aloud through the speaker, even in vibrate mode.
    try {
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
        shouldRouteThroughEarpiece: false,
        interruptionMode: "doNotMix",
      });
    } catch {}

    // Reuse an already-healthy loaded player; otherwise (first play or prior error) load fresh.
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

  const progress = state.duration ? Math.min(1, state.currentTime / state.duration) : 0;
  const seconds = Math.round(state.playing || state.currentTime ? state.currentTime : state.duration || 0);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", width: 200 }}>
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
      <Text style={{ color, fontSize: 12 }}>
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </Text>
    </View>
  );
}

export function MessageBubble({ message, mine, read, onOpenImage }) {
  const { c } = useTheme();
  const textColor = mine ? c.onBubbleMine : c.text;
  const subColor = mine ? "#C9D4E6" : c.subtext;

  return (
    <View
      style={{
        alignSelf: mine ? "flex-end" : "flex-start",
        maxWidth: "80%",
        marginVertical: 3,
        marginHorizontal: 10,
        padding: message.image ? 4 : 10,
        paddingBottom: 6,
        borderRadius: 16,
        borderBottomRightRadius: mine ? 4 : 16,
        borderBottomLeftRadius: mine ? 16 : 4,
        backgroundColor: mine ? c.bubbleMine : c.bubbleTheirs,
      }}
    >
      {!!message.image && (
        <Pressable onPress={() => onOpenImage(message.image)}>
          <Image source={{ uri: message.image, headers: MEDIA_HEADERS }} style={{ width: 220, height: 220, borderRadius: 12, backgroundColor: c.input }} />
        </Pressable>
      )}
      {!!message.audio && <VoiceMessage uri={message.audio} color={textColor} />}
      {!!message.text && <Text style={{ color: textColor, fontSize: 16, padding: message.image ? 6 : 0 }}>{message.text}</Text>}
      <Text style={{ color: subColor, fontSize: 11, alignSelf: "flex-end", marginTop: 3, marginRight: message.image ? 6 : 0 }}>
        {timeOfDay(message.created_at)}
        {mine && <Text style={{ color: read ? "#8FD3FF" : subColor }}>{read ? "  ✓✓" : "  ✓"}</Text>}
      </Text>
    </View>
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
