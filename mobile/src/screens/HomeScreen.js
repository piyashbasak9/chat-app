// Home = my conversations, with a search box on top.
import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, Text, View } from "react-native";
import { api } from "../api";
import { Avatar, Button, Empty, Input } from "../components/ui";
import { useTheme } from "../theme";
import { chatTime } from "../utils";

export default function HomeScreen({ navigation }) {
  const { c } = useTheme();
  const [chats, setChats] = useState(null); // null = still loading
  const [search, setSearch] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setChats(await api(`/conversations/?search=${encodeURIComponent(search)}`));
    } catch {}
  }, [search]);

  // Reload while this tab is open (every 5 seconds) and whenever the search changes.
  useFocusEffect(
    useCallback(() => {
      const timer = setTimeout(load, 250);
      const poll = setInterval(load, 5000);
      return () => {
        clearTimeout(timer);
        clearInterval(poll);
      };
    }, [load])
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ padding: 12, backgroundColor: c.card, borderBottomWidth: 1, borderBottomColor: c.border }}>
        <Input value={search} onChangeText={setSearch} placeholder="🔍  Search your chats" />
      </View>
      <FlatList
        data={chats || []}
        keyExtractor={(chat) => String(chat.id)}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
          />
        }
        ListEmptyComponent={
          chats && (
            <Empty icon="💬" title={search ? "No chats found" : "No conversations yet"}>
              {search ? "Try a different name." : "Find someone interesting and say hello!"}
              {!search && <Button title="Find people" onPress={() => navigation.navigate("People")} style={{ marginTop: 16, paddingHorizontal: 30 }} />}
            </Empty>
          )
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => navigation.navigate("Chat", { conversationId: item.id, other: item.other })}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", padding: 14, backgroundColor: pressed ? c.input : c.card, borderBottomWidth: 1, borderBottomColor: c.border })}
          >
            <Avatar uri={item.other.avatar} name={item.other.name} online={item.other.is_online} size={54} />
            <View style={{ flex: 1, marginHorizontal: 12 }}>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{item.other.name}</Text>
              <Text numberOfLines={1} style={{ color: item.unread ? c.text : c.subtext, marginTop: 3, fontWeight: item.unread ? "600" : "400" }}>
                {item.last_message}
              </Text>
            </View>
            <View style={{ alignItems: "flex-end" }}>
              <Text style={{ color: item.unread ? c.primary : c.subtext, fontSize: 12 }}>{chatTime(item.last_message_at)}</Text>
              {item.unread > 0 && (
                <View style={{ backgroundColor: c.primary, borderRadius: 11, minWidth: 22, height: 22, alignItems: "center", justifyContent: "center", marginTop: 6, paddingHorizontal: 6 }}>
                  <Text style={{ color: c.onPrimary, fontSize: 12, fontWeight: "700" }}>{item.unread}</Text>
                </View>
              )}
            </View>
          </Pressable>
        )}
      />
    </View>
  );
}
