// Another person's profile: picture, bio, interests, album, and a "Message" button.
import { useEffect, useState } from "react";
import { Alert, Image, Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { api } from "../api";
import { Avatar, Button } from "../components/ui";
import { useTheme } from "../theme";
import { getErrorMessage, lastSeenText } from "../utils";

const REPORT_REASONS = ["Fake profile", "Spam or scam", "Inappropriate photos", "Harassment or abuse", "Under 18"];

export function ImageViewer({ uri, onClose }) {
  return (
    <Modal visible={!!uri} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.92)", justifyContent: "center" }}>
        {!!uri && <Image source={{ uri }} resizeMode="contain" style={{ width: "100%", height: "80%" }} />}
      </Pressable>
    </Modal>
  );
}

export default function UserDetailScreen({ route, navigation }) {
  const { c } = useTheme();
  const { width } = useWindowDimensions();
  const [user, setUser] = useState(null);
  const [big, setBig] = useState(null);
  const [opening, setOpening] = useState(false);
  const [reporting, setReporting] = useState(false);

  useEffect(() => {
    api(`/users/${route.params.userId}/`).then(setUser).catch((e) => Alert.alert("Oops", getErrorMessage(e)));
  }, []);

  if (!user) return <View style={{ flex: 1, backgroundColor: c.bg }} />;

  const message = async () => {
    setOpening(true);
    try {
      const chat = await api("/conversations/", { method: "POST", body: { user_id: user.id } });
      navigation.navigate("Chat", { conversationId: chat.id, other: chat.other });
    } catch (e) {
      Alert.alert("Oops", getErrorMessage(e));
    }
    setOpening(false);
  };

  const block = () =>
    Alert.alert(`Block ${user.name}?`, "You won't see each other or be able to message anymore.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Block",
        style: "destructive",
        onPress: async () => {
          try {
            await api(`/users/${user.id}/block/`, { method: "POST" });
            navigation.popToTop();
          } catch (e) {
            Alert.alert("Oops", getErrorMessage(e));
          }
        },
      },
    ]);

  const report = async (reason) => {
    setReporting(false);
    try {
      const res = await api(`/users/${user.id}/report/`, { method: "POST", body: { reason } });
      Alert.alert("Reported", res.detail);
    } catch (e) {
      Alert.alert("Oops", getErrorMessage(e));
    }
  };

  const tile = (width - 32 - 12) / 3;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16 }}>
      <View style={{ alignItems: "center", backgroundColor: c.card, borderRadius: 20, padding: 20 }}>
        <Pressable onPress={() => user.avatar && setBig(user.avatar)}>
          <Avatar uri={user.avatar} name={user.name} size={120} online={user.is_online} />
        </Pressable>
        <Text style={{ color: c.text, fontSize: 24, fontWeight: "700", marginTop: 12 }}>
          {user.name}
          {user.age ? `, ${user.age}` : ""}
        </Text>
        <Text style={{ color: user.is_online ? c.online : c.subtext, marginTop: 2 }}>{lastSeenText(user.is_online, user.last_seen)}</Text>
        <Button title="💬  Message" onPress={message} loading={opening} style={{ marginTop: 16, alignSelf: "stretch" }} />
      </View>

      {!!user.bio && <Section title="About">{user.bio}</Section>}
      {!!user.interest && <Section title="Interests">{user.interest}</Section>}
      {!!user.gender && <Section title="Gender">{user.gender[0].toUpperCase() + user.gender.slice(1)}</Section>}

      {user.private_photo_count > 0 && user.photos.length === 0 && (
        <Text style={{ color: c.subtext, marginTop: 18 }}>🔒 {user.private_photo_count} private {user.private_photo_count === 1 ? "photo" : "photos"}</Text>
      )}
      {user.photos.length > 0 && (
        <View style={{ marginTop: 18 }}>
          <Text style={{ color: c.subtext, fontSize: 13, marginBottom: 8 }}>
            ALBUM{user.private_photo_count > 0 ? `  ·  🔒 ${user.private_photo_count} private` : ""}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {user.photos.map((p) => (
              <Pressable key={p.id} onPress={() => setBig(p.image)}>
                <Image source={{ uri: p.image }} style={{ width: tile, height: tile, borderRadius: 10, backgroundColor: c.input }} />
              </Pressable>
            ))}
          </View>
        </View>
      )}

      <View style={{ flexDirection: "row", marginTop: 30 }}>
        <Button title="Report" kind="secondary" onPress={() => setReporting(true)} style={{ flex: 1, marginRight: 8 }} />
        <Button title="Block" kind="danger" onPress={block} style={{ flex: 1 }} />
      </View>

      <Modal visible={reporting} transparent animationType="fade" onRequestClose={() => setReporting(false)}>
        <Pressable onPress={() => setReporting(false)} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", padding: 30 }}>
          <View style={{ backgroundColor: c.card, borderRadius: 16, padding: 16 }}>
            <Text style={{ color: c.text, fontSize: 18, fontWeight: "700", marginBottom: 8 }}>What is the problem?</Text>
            {REPORT_REASONS.map((reason) => (
              <Pressable key={reason} onPress={() => report(reason)} style={{ paddingVertical: 12 }}>
                <Text style={{ color: c.text, fontSize: 16 }}>{reason}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
      <ImageViewer uri={big} onClose={() => setBig(null)} />
    </ScrollView>
  );
}

function Section({ title, children }) {
  const { c } = useTheme();
  return (
    <View style={{ marginTop: 18 }}>
      <Text style={{ color: c.subtext, fontSize: 13, marginBottom: 4 }}>{title.toUpperCase()}</Text>
      <Text style={{ color: c.text, fontSize: 16, lineHeight: 22 }}>{children}</Text>
    </View>
  );
}
