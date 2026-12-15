// Floating top in-app notification banner when a message arrives while the user is on another screen.
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { subscribeInAppBanner } from "../notifications";
import { useTheme } from "../theme";
import { Avatar } from "./ui";

export default function InAppBanner({ navigationRef }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [banner, setBanner] = useState(null);
  const timer = useRef(null);

  useEffect(() => {
    return subscribeInAppBanner((payload) => {
      setBanner(payload);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setBanner(null), 4000);
    });
  }, []);

  if (!banner) return null;

  const open = () => {
    const b = banner;
    clearTimeout(timer.current);
    setBanner(null);
    if (navigationRef.isReady() && b.conversationId) {
      navigationRef.navigate("Chat", { conversationId: b.conversationId, other: b.other, jumpToMessageId: b.messageId });
    }
  };

  return (
    <Pressable
      onPress={open}
      style={{
        position: "absolute",
        top: insets.top + 8,
        left: 12,
        right: 12,
        backgroundColor: c.card,
        borderRadius: 16,
        padding: 12,
        flexDirection: "row",
        alignItems: "center",
        borderWidth: 1,
        borderColor: c.border,
        elevation: 8,
        shadowColor: "#000",
        shadowOpacity: 0.2,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 3 },
      }}
    >
      <Avatar uri={banner.avatar} name={banner.title} size={42} />
      <View style={{ flex: 1, marginHorizontal: 10 }}>
        <Text numberOfLines={1} style={{ color: c.text, fontWeight: "700", fontSize: 15 }}>
          {banner.title}
        </Text>
        <Text numberOfLines={2} style={{ color: c.subtext, fontSize: 13, marginTop: 2 }}>
          {banner.body}
        </Text>
      </View>
      <Pressable onPress={() => setBanner(null)} hitSlop={10}>
        <Ionicons name="close" size={20} color={c.subtext} />
      </Pressable>
    </Pressable>
  );
}
