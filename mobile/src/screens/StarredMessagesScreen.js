// Starred messages across all conversations.
import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { api } from "../api";
import { Empty } from "../components/ui";
import { useTheme } from "../theme";
import { chatTime } from "../utils";

export default function StarredMessagesScreen({ navigation }) {
  const { c } = useTheme();
  const [items, setItems] = useState(null);

  useFocusEffect(
    useCallback(() => {
      api("/messages/starred/").then(setItems).catch(() => setItems([]));
    }, [])
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <FlatList
        data={items || []}
        keyExtractor={(m) => String(m.id)}
        ListEmptyComponent={items && <Empty icon="⭐" title="No starred messages">Long-press any message in a chat and tap Star to save it here.</Empty>}
        renderItem={({ item }) => (
          <Pressable
            onPress={() =>
              navigation.navigate("Chat", {
                conversationId: item.conversation,
                other: { id: item.sender, name: item.sender_name },
                jumpToMessageId: item.id,
              })
            }
            style={{ backgroundColor: c.card, padding: 14, borderBottomWidth: 1, borderBottomColor: c.border }}
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={{ color: c.primary, fontWeight: "700", fontSize: 13 }}>⭐ {item.sender_name}</Text>
              <Text style={{ color: c.subtext, fontSize: 12 }}>{chatTime(item.created_at)}</Text>
            </View>
            <Text numberOfLines={3} style={{ color: c.text, fontSize: 15, marginTop: 4 }}>
              {item.text || (item.image ? "📷 Photo" : "🎤 Voice message")}
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}
