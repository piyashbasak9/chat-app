// My profile: edit my info, manage my album, choose theme, log out.
// Also used as the first-time "complete your profile" screen (setup = true).
import * as ImagePicker from "expo-image-picker";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Image, Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { api, fileFromUri } from "../api";
import { useAuth } from "../auth";
import { Avatar, Button, Chip, Input, Label } from "../components/ui";
import { useTheme } from "../theme";
import { getErrorMessage } from "../utils";
import { ImageViewer } from "./UserDetailScreen";

const PICKER = { mediaTypes: ["images"], quality: 0.7 };

export default function ProfileScreen({ setup, navigation }) {
  const { c, mode, setMode } = useTheme();
  const { user, refreshUser, signOut } = useAuth();
  const { width } = useWindowDimensions();
  const [name, setName] = useState(user.name);
  const [age, setAge] = useState(user.age ? String(user.age) : "");
  const [gender, setGender] = useState(user.gender);
  const [interest, setInterest] = useState(user.interest);
  const [bio, setBio] = useState(user.bio);
  const [notes, setNotes] = useState(user.notes);
  const [saving, setSaving] = useState(false);
  const [big, setBig] = useState(null);
  const [selected, setSelected] = useState(null); // album photo opened full screen
  const [uploading, setUploading] = useState(false);
  const [blocked, setBlocked] = useState([]); // people I blocked

  useEffect(() => {
    if (!setup) api("/me/blocked/").then(setBlocked).catch(() => {});
  }, [setup]);

  const attempt = async (fn) => {
    try {
      await fn();
    } catch (e) {
      Alert.alert("Oops", getErrorMessage(e));
    }
  };

  const save = async () => {
    if (!name.trim()) return Alert.alert("Name needed", "Please enter your name.");
    setSaving(true);
    await attempt(async () => {
      await api("/me/", { method: "PATCH", body: { name: name.trim(), age: age ? Number(age) : null, gender, interest, bio, notes } });
      await refreshUser();
      if (!setup) Alert.alert("Saved ✓");
    });
    setSaving(false);
  };

  const pick = async (options) => {
    const result = await ImagePicker.launchImageLibraryAsync(options);
    return result.canceled ? [] : result.assets;
  };

  // Pick a picture and upload it as my profile picture (shown round, so no cropping screen is needed).
  const changeAvatar = () =>
    attempt(async () => {
      const [asset] = await pick(PICKER);
      if (!asset) return;
      setUploading(true);
      try {
        const form = new FormData();
        form.append("avatar", fileFromUri(asset.uri, "avatar.jpg", asset.mimeType || "image/jpeg"));
        await api("/me/", { method: "PATCH", form });
        await refreshUser();
      } finally {
        setUploading(false);
      }
    });

  // Step 1: ask who may see the photos. Step 2: pick and upload them.
  const addPhoto = () =>
    Alert.alert("Who can see these photos?", "Private photos are only visible to you.", [
      { text: "Everyone (public)", onPress: () => uploadPhotos(true) },
      { text: "Only me (private)", onPress: () => uploadPhotos(false) },
      { text: "Cancel", style: "cancel" },
    ]);

  const uploadPhotos = (isPublic) =>
    attempt(async () => {
      const assets = await pick({ ...PICKER, allowsMultipleSelection: true, orderedSelection: true, selectionLimit: 6 });
      for (const asset of assets) {
        const form = new FormData();
        form.append("image", fileFromUri(asset.uri, asset.fileName || "photo.jpg", asset.mimeType || "image/jpeg"));
        form.append("is_public", isPublic ? "true" : "false");
        await api("/me/photos/", { method: "POST", form });
      }
      await refreshUser();
    });

  const togglePrivacy = (photo) =>
    attempt(async () => {
      await api(`/me/photos/${photo.id}/`, { method: "PATCH", body: { is_public: !photo.is_public } });
      await refreshUser();
      setSelected({ ...photo, is_public: !photo.is_public });
    });

  const deletePhoto = (photo) =>
    Alert.alert("Delete this photo?", "This cannot be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () =>
          attempt(async () => {
            await api(`/me/photos/${photo.id}/`, { method: "DELETE" });
            setSelected(null);
            await refreshUser();
          }),
      },
    ]);

  const unblock = (person) =>
    attempt(async () => {
      await api(`/users/${person.id}/block/`, { method: "DELETE" });
      setBlocked((list) => list.filter((p) => p.id !== person.id));
    });

  const deleteAccount = () =>
    Alert.alert("Delete account?", "Your profile, photos and chats will be removed forever.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => attempt(async () => { await api("/me/", { method: "DELETE" }); await signOut(); }) },
    ]);

  const tile = (width - 32 - 12) / 3;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      {setup && (
        <View style={{ marginTop: 40, marginBottom: 10 }}>
          <Text style={{ color: c.text, fontSize: 26, fontWeight: "800" }}>Welcome! 👋</Text>
          <Text style={{ color: c.subtext, marginTop: 4 }}>Tell people a little about yourself. You can change everything later.</Text>
        </View>
      )}

      <View style={{ alignItems: "center", marginVertical: 12 }}>
        <Pressable onPress={changeAvatar}>
          <Avatar uri={user.avatar} name={user.name || "?"} size={110} />
          {uploading && (
            <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, borderRadius: 55, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "center" }}>
              <ActivityIndicator color="#fff" />
            </View>
          )}
          <View style={{ position: "absolute", right: 0, bottom: 0, backgroundColor: c.primary, borderRadius: 16, paddingHorizontal: 9, paddingVertical: 5 }}>
            <Text style={{ color: c.onPrimary }}>📷</Text>
          </View>
        </Pressable>
        <Text style={{ color: c.subtext, marginTop: 8 }}>{user.email}</Text>
      </View>

      <Label>Name</Label>
      <Input value={name} onChangeText={setName} autoCapitalize="words" placeholder="Your name" />
      <Label>Age</Label>
      <Input value={age} onChangeText={setAge} keyboardType="number-pad" maxLength={3} placeholder="18 or older" />
      <Label>Gender</Label>
      <View style={{ flexDirection: "row" }}>
        {[["male", "Male"], ["female", "Female"], ["other", "Other"]].map(([v, l]) => (
          <Chip key={v} title={l} selected={gender === v} onPress={() => setGender(v)} />
        ))}
      </View>
      <Label>Interests (e.g. music, travel, cooking)</Label>
      <Input value={interest} onChangeText={setInterest} placeholder="What do you enjoy?" />
      <Label>Bio</Label>
      <Input value={bio} onChangeText={setBio} multiline maxLength={500} placeholder="A few words about you" style={{ minHeight: 90, textAlignVertical: "top" }} />
      <Label>Private notes (only you can see this)</Label>
      <Input value={notes} onChangeText={setNotes} multiline maxLength={500} placeholder="Anything you want to remember" style={{ minHeight: 70, textAlignVertical: "top" }} />
      <Button title={setup ? "Continue" : "Save changes"} onPress={save} loading={saving} style={{ marginTop: 22 }} />

      {!setup && (
        <View>
          <Text style={{ color: c.text, fontSize: 18, fontWeight: "700", marginTop: 30, marginBottom: 10 }}>My album</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {user.photos.map((p) => (
              <Pressable key={p.id} onPress={() => setSelected(p)}>
                <Image source={{ uri: p.image }} style={{ width: tile, height: tile, borderRadius: 10, backgroundColor: c.input }} />
                {!p.is_public && (
                  <View style={{ position: "absolute", right: 6, bottom: 6, backgroundColor: "rgba(0,0,0,0.6)", borderRadius: 10, paddingHorizontal: 6, paddingVertical: 2 }}>
                    <Text style={{ fontSize: 12 }}>🔒</Text>
                  </View>
                )}
              </Pressable>
            ))}
            <Pressable onPress={addPhoto} style={{ width: tile, height: tile, borderRadius: 10, backgroundColor: c.input, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ color: c.subtext, fontSize: 36 }}>+</Text>
            </Pressable>
          </View>
          <Text style={{ color: c.subtext, fontSize: 12, marginTop: 8 }}>🔒 = private (only you). Tap a photo to view, change privacy or delete it.</Text>

          <Text style={{ color: c.text, fontSize: 18, fontWeight: "700", marginTop: 30, marginBottom: 10 }}>Blocked people</Text>
          {blocked.length === 0 && <Text style={{ color: c.subtext }}>You have not blocked anyone.</Text>}
          {blocked.map((p) => (
            <View key={p.id} style={{ flexDirection: "row", alignItems: "center", marginBottom: 10 }}>
              <Avatar uri={p.avatar} name={p.name || "?"} size={44} />
              <Text style={{ color: c.text, flex: 1, marginLeft: 12, fontWeight: "600" }}>{p.name}</Text>
              <Button title="Unblock" kind="secondary" onPress={() => unblock(p)} />
            </View>
          ))}

          <Text style={{ color: c.text, fontSize: 18, fontWeight: "700", marginTop: 30, marginBottom: 10 }}>Appearance</Text>
          <View style={{ flexDirection: "row" }}>
            {[["system", "Auto"], ["light", "Light"], ["dark", "Dark"]].map(([v, l]) => (
              <Chip key={v} title={l} selected={mode === v} onPress={() => setMode(v)} />
            ))}
          </View>

          <Button title="⭐  Starred messages" kind="secondary" onPress={() => navigation?.navigate("StarredMessages")} style={{ marginTop: 22 }} />
          <Button title="🔔  Notifications & Background Help" kind="secondary" onPress={() => navigation?.navigate("NotificationSettings")} style={{ marginTop: 10 }} />

          <Button title="Log out" kind="secondary" onPress={signOut} style={{ marginTop: 24 }} />
          <Button title="Delete my account" kind="danger" onPress={deleteAccount} style={{ marginTop: 10, borderWidth: 0 }} />
        </View>
      )}
      <ImageViewer uri={big} onClose={() => setBig(null)} />

      {/* My album photo, full screen, with its actions */}
      <Modal visible={!!selected} animationType="fade" onRequestClose={() => setSelected(null)}>
        <View style={{ flex: 1, backgroundColor: "#000" }}>
          {!!selected && <Image source={{ uri: selected.image }} resizeMode="contain" style={{ flex: 1 }} />}
          <View style={{ padding: 16, paddingBottom: 30, backgroundColor: c.card }}>
            <Text style={{ color: c.subtext, textAlign: "center", marginBottom: 12 }}>
              {selected?.is_public ? "🌍 Public: everyone can see this photo" : "🔒 Private: only you can see this photo"}
            </Text>
            <View style={{ flexDirection: "row" }}>
              <Button title={selected?.is_public ? "Make private" : "Make public"} kind="secondary" onPress={() => togglePrivacy(selected)} style={{ flex: 1, marginRight: 8 }} />
              <Button title="Delete" kind="danger" onPress={() => deletePhoto(selected)} style={{ flex: 1 }} />
            </View>
            <Button title="Close" kind="secondary" onPress={() => setSelected(null)} style={{ marginTop: 10, borderWidth: 0 }} />
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}
