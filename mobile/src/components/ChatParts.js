// Pieces of the chat screen: message bubble, voice message player, emoji panel.
import { Ionicons } from "@expo/vector-icons";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { FlatList, Image, Pressable, Text, View } from "react-native";
import { useTheme } from "../theme";
import { timeOfDay } from "../utils";

function VoiceMessage({ uri, color }) {
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);
  const progress = status.duration ? status.currentTime / status.duration : 0;

  const toggle = async () => {
    if (status.playing) return player.pause();
    // Finished (or stopped at the very end)? Rewind first, and wait for it, then play again.
    if (status.didJustFinish || (status.duration && status.currentTime >= status.duration - 0.2)) await player.seekTo(0);
    player.play();
  };

  const seconds = Math.round(status.playing || status.currentTime ? status.currentTime : status.duration || 0);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", width: 200 }}>
      <Pressable onPress={toggle} hitSlop={8}>
        <Ionicons name={status.playing ? "pause-circle" : "play-circle"} size={38} color={color} />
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
          <Image source={{ uri: message.image }} style={{ width: 220, height: 220, borderRadius: 12, backgroundColor: c.input }} />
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
