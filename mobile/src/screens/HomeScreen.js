// Home = connection banner, who is online right now, then my conversations (instant offline cache + drafts + ticks).
import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffect, useState } from "react";
import { Alert, FlatList, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { api } from "../api";
import { StatusTick } from "../components/ChatParts";
import { Avatar, Button, Empty, Input } from "../components/ui";
import { ConnectionBanner } from "../network";
import { getAllDraftsSync, getCachedChatsSync, loadCachedChats, saveCachedChats, subscribeDrafts } from "../storage";
import { useTheme } from "../theme";
import { chatTime, getErrorMessage } from "../utils";

export default function HomeScreen({ navigation }) {
  const { c } = useTheme();
  const [chats, setChats] = useState(() => getCachedChatsSync());
  const [online, setOnline] = useState([]);
  const [drafts, setDrafts] = useState(() => getAllDraftsSync());
  const [search, setSearch] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    loadCachedChats().then((cached) => cached && setChats((old) => old || cached));
    return subscribeDrafts(setDrafts);
  }, []);

  const load = useCallback(async () => {
    try {
      const list = await api(`/conversations/?search=${encodeURIComponent(search)}`);
      setChats(list);
      if (!search) saveCachedChats(list);
      setOnline(await api("/online-users/"));
    } catch {}
  }, [search]);

  const openChat = async (person) => {
    try {
      const chat = await api("/conversations/", { method: "POST", body: { user_id: person.id } });
      navigation.navigate("Chat", { conversationId: chat.id, other: chat.other });
    } catch (e) {
      Alert.alert("Oops", getErrorMessage(e));
    }
  };

  const openChatMenu = (chat) => {
    const updatePref = async (body) => {
      try {
        await api(`/conversations/${chat.id}/preferences/`, { method: "PATCH", body });
        load();
      } catch (e) {
        Alert.alert("Oops", getErrorMessage(e));
      }
    };
    const muteOptions = () =>
      Alert.alert(`Mute ${chat.other.name}`, "Choose how long to mute notifications:", [
        { text: "8 hours", onPress: () => updatePref({ mute: "8h" }) },
        { text: "1 week", onPress: () => updatePref({ mute: "1w" }) },
        { text: "Always", onPress: () => updatePref({ mute: "always" }) },
        { text: "Cancel", style: "cancel" },
      ]);
    Alert.alert(chat.other.name, "", [
      { text: chat.is_pinned ? "Unpin chat" : "Pin chat", onPress: () => updatePref({ pin: !chat.is_pinned }) },
      chat.is_muted
        ? { text: "Unmute notifications", onPress: () => updatePref({ mute: "off" }) }
        : { text: "Mute notifications…", onPress: muteOptions },
      { text: chat.is_archived ? "Unarchive" : "Archive", onPress: () => updatePref({ archived: !chat.is_archived }) },
      { text: chat.marked_unread ? "Mark as read" : "Mark as unread", onPress: () => updatePref({ marked_unread: !chat.marked_unread }) },
      { text: "Cancel", style: "cancel" },
    ]);
  };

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
      <ConnectionBanner />
      <View style={{ padding: 12, backgroundColor: c.card, borderBottomWidth: 1, borderBottomColor: c.border }}>
        <Input value={search} onChangeText={setSearch} placeholder="🔍  Search your chats" />
      </View>
      {!search && online.length > 0 && (
        <View style={{ backgroundColor: c.card, borderBottomWidth: 1, borderBottomColor: c.border }}>
          <Text style={{ color: c.subtext, fontSize: 12, fontWeight: "600", marginLeft: 14, marginTop: 10 }}>ONLINE NOW</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 8, paddingVertical: 10 }}>
            {online.map((person) => (
              <Pressable key={person.id} onPress={() => openChat(person)} style={{ width: 72, alignItems: "center", marginHorizontal: 4 }}>
                <Avatar uri={person.avatar} name={person.name} online size={58} />
                <Text numberOfLines={1} style={{ color: c.text, fontSize: 12, marginTop: 5 }}>
                  {person.name}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}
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
        renderItem={({ item }) => {
          const draft = drafts[item.id];
          return (
            <Pressable
              onPress={() => navigation.navigate("Chat", { conversationId: item.id, other: item.other })}
              onLongPress={() => openChatMenu(item)}
              android_ripple={{ color: c.border }}
              style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", padding: 14, backgroundColor: pressed ? c.input : c.card, borderBottomWidth: 1, borderBottomColor: c.border })}
            >
              <Avatar uri={item.other.avatar} name={item.other.name} online={item.other.is_online} size={54} />
              <View style={{ flex: 1, marginHorizontal: 12 }}>
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>{item.other.name}</Text>
                  {item.is_pinned && <Text style={{ marginLeft: 5, fontSize: 12 }}>📌</Text>}
                  {item.is_muted && <Text style={{ marginLeft: 5, fontSize: 12 }}>🔇</Text>}
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", marginTop: 3 }}>
                  {!item.typing_text && !draft && item.last_message_mine && item.last_message_status && (
                    <View style={{ marginRight: 4 }}>
                      <StatusTick status={item.last_message_status} color={c.subtext} seenColor={c.primary} />
                    </View>
                  )}
                  <Text
                    numberOfLines={1}
                    style={{
                      flex: 1,
                      color: item.typing_text ? c.online : draft ? c.danger : item.unread ? c.text : c.subtext,
                      fontWeight: item.typing_text || item.unread ? "600" : "400",
                    }}
                  >
                    {item.typing_text || (draft ? `Draft: ${draft}` : item.last_message)}
                  </Text>
                </View>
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
          );
        }}
      />
    </View>
  );
}
