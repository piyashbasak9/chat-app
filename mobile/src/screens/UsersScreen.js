// "People" tab: everyone on the app, with filters.
import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { api } from "../api";
import { Avatar, Chip, Empty, Input } from "../components/ui";
import { useTheme } from "../theme";

const GENDERS = [["", "All"], ["male", "Male"], ["female", "Female"], ["other", "Other"]];

export default function UsersScreen({ navigation }) {
  const { c } = useTheme();
  const [users, setUsers] = useState(null);
  const [search, setSearch] = useState("");
  const [gender, setGender] = useState("");
  const [onlineOnly, setOnlineOnly] = useState(false);
  const [minAge, setMinAge] = useState("");
  const [maxAge, setMaxAge] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const q = new URLSearchParams({ search, gender, min_age: minAge, max_age: maxAge, online: onlineOnly ? "1" : "" });
    try {
      setUsers(await api(`/users/?${q}`));
    } catch {}
  }, [search, gender, minAge, maxAge, onlineOnly]);

  // Reload when a filter changes (after a short pause while typing) and when the tab is opened.
  useFocusEffect(
    useCallback(() => {
      const timer = setTimeout(load, 300);
      return () => clearTimeout(timer);
    }, [load])
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ padding: 12, backgroundColor: c.card, borderBottomWidth: 1, borderBottomColor: c.border }}>
        <Input value={search} onChangeText={setSearch} placeholder="🔍  Search by name" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10 }} keyboardShouldPersistTaps="handled">
          {GENDERS.map(([value, label]) => (
            <Chip key={label} title={label} selected={gender === value} onPress={() => setGender(value)} />
          ))}
          <Chip title="● Online now" selected={onlineOnly} onPress={() => setOnlineOnly(!onlineOnly)} />
        </ScrollView>
        <View style={{ flexDirection: "row", alignItems: "center", marginTop: 10 }}>
          <Text style={{ color: c.subtext, marginRight: 8 }}>Age</Text>
          <Input value={minAge} onChangeText={setMinAge} keyboardType="number-pad" maxLength={3} placeholder="from" style={{ width: 70, textAlign: "center", paddingVertical: 8 }} />
          <Text style={{ color: c.subtext, marginHorizontal: 8 }}>to</Text>
          <Input value={maxAge} onChangeText={setMaxAge} keyboardType="number-pad" maxLength={3} placeholder="to" style={{ width: 70, textAlign: "center", paddingVertical: 8 }} />
        </View>
      </View>

      <FlatList
        data={users || []}
        keyExtractor={(u) => String(u.id)}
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
        ListEmptyComponent={users && <Empty icon="🔎" title="Nobody found">Try changing the filters.</Empty>}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => navigation.navigate("UserDetail", { userId: item.id })}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", padding: 14, backgroundColor: pressed ? c.input : c.card, borderBottomWidth: 1, borderBottomColor: c.border })}
          >
            <Avatar uri={item.avatar} name={item.name} online={item.is_online} size={60} />
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={{ color: c.text, fontSize: 17, fontWeight: "600" }}>
                {item.name}
                {item.age ? `, ${item.age}` : ""}
              </Text>
              <Text style={{ color: c.subtext, marginTop: 2, textTransform: "capitalize" }}>{item.gender}</Text>
              {!!item.interest && (
                <Text numberOfLines={1} style={{ color: c.subtext, marginTop: 2 }}>
                  {item.interest}
                </Text>
              )}
            </View>
          </Pressable>
        )}
      />
    </View>
  );
}
