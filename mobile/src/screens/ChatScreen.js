// One conversation. Looks like WhatsApp: bubbles, ticks, photos, voice messages, emojis.
// New messages arrive by asking the server every 3 seconds (simple and reliable for phase 1).
import { Ionicons } from "@expo/vector-icons";
import { useHeaderHeight } from "@react-navigation/elements";
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from "expo-audio";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, FlatList, Keyboard, KeyboardAvoidingView, Pressable, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, fileFromUri } from "../api";
import { useAuth } from "../auth";
import { callsSupported } from "../config";
import { EmojiPanel, MessageBubble } from "../components/ChatParts";
import { Avatar } from "../components/ui";
import { setOpenConversation } from "../notifications";
import { playMessageSound } from "../sounds";
import { useTheme } from "../theme";
import { getErrorMessage, lastSeenText } from "../utils";
import { ImageViewer } from "./UserDetailScreen";

export default function ChatScreen({ route, navigation }) {
  const { conversationId, other } = route.params;
  const { c } = useTheme();
  const { user } = useAuth();
  const headerHeight = useHeaderHeight();

  const [messages, setMessages] = useState([]);
  const [status, setStatus] = useState({ online: false, lastSeen: null, readUpTo: 0 });
  const [text, setText] = useState("");
  const [showEmoji, setShowEmoji] = useState(false);
  const [bigImage, setBigImage] = useState(null);
  const [sending, setSending] = useState(false);
  const lastId = useRef(0);

  // ---- receiving ----
  const fetchMessages = useCallback(async () => {
    try {
      const after = lastId.current ? `?after=${lastId.current}` : "";
      const data = await api(`/conversations/${conversationId}/messages/${after}`);
      setStatus({ online: data.other_is_online, lastSeen: data.other_last_seen, readUpTo: data.read_up_to });
      addMessages(data.messages);
    } catch {}
  }, [conversationId]);

  const addMessages = (incoming) => {
    if (!incoming.length) return;
    if (lastId.current && incoming.some((m) => m.sender !== user.id)) playMessageSound(); // a new message from the other person (not the first load)
    lastId.current = Math.max(lastId.current, ...incoming.map((m) => m.id));
    setMessages((old) => {
      const known = new Set(old.map((m) => m.id));
      return [...old, ...incoming.filter((m) => !known.has(m.id))];
    });
  };

  useEffect(() => {
    setOpenConversation(conversationId); // no banner for the chat you're reading
    fetchMessages();
    const poll = setInterval(fetchMessages, 3000);
    return () => {
      clearInterval(poll);
      setOpenConversation(null);
    };
  }, [fetchMessages]);

  // Header: avatar, name, online / last seen
  const startCall = async (video) => {
    try {
      const call = await api("/calls/", { method: "POST", body: { user_id: other.id, video } });
      navigation.navigate("Call", { call });
    } catch (e) {
      Alert.alert("Call", getErrorMessage(e));
    }
  };

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () =>
        callsSupported && (
          <View style={{ flexDirection: "row" }}>
            <Pressable onPress={() => startCall(false)} hitSlop={8} style={{ padding: 8 }}>
              <Ionicons name="call" size={24} color={c.primary} />
            </Pressable>
            <Pressable onPress={() => startCall(true)} hitSlop={8} style={{ padding: 8 }}>
              <Ionicons name="videocam" size={26} color={c.primary} />
            </Pressable>
          </View>
        ),
      headerTitle: () => (
        <Pressable onPress={() => navigation.navigate("UserDetail", { userId: other.id })} style={{ flexDirection: "row", alignItems: "center" }}>
          <Avatar uri={other.avatar} name={other.name} size={36} />
          <View style={{ marginLeft: 10 }}>
            <Text style={{ color: c.text, fontSize: 16, fontWeight: "700" }}>{other.name}</Text>
            <Text style={{ color: status.online ? c.online : c.subtext, fontSize: 12 }}>{lastSeenText(status.online, status.lastSeen)}</Text>
          </View>
        </Pressable>
      ),
    });
  }, [navigation, other, status, c]);

  // ---- sending ----
  const send = async (form) => {
    setSending(true);
    try {
      addMessages([await api(`/conversations/${conversationId}/messages/`, { method: "POST", form })]);
      return true;
    } catch (e) {
      Alert.alert("Not sent", getErrorMessage(e));
      return false;
    } finally {
      setSending(false);
    }
  };

  const sendText = async () => {
    const body = text.trim();
    if (!body) return;
    setText("");
    const form = new FormData();
    form.append("text", body);
    if (!(await send(form))) setText(body); // give the text back if it failed
  };

  const sendFile = (field, uri, name, type) => {
    const form = new FormData();
    form.append(field, fileFromUri(uri, name, type));
    return send(form);
  };

  const attachPhoto = () =>
    Alert.alert("Send a photo", "", [
      { text: "Take photo", onPress: () => pickImage(true) },
      { text: "Choose from gallery", onPress: () => pickImage(false) },
      { text: "Cancel", style: "cancel" },
    ]);

  const pickImage = async (useCamera) => {
    const options = { mediaTypes: ["images"], quality: 0.7 };
    if (useCamera) {
      const { granted } = await ImagePicker.requestCameraPermissionsAsync();
      if (!granted) return Alert.alert("Camera is off", "Allow camera access in your phone settings.");
    }
    const result = useCamera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    if (!result.canceled) sendFile("image", result.assets[0].uri, "photo.jpg", "image/jpeg");
  };

  // ---- voice messages: tap mic to start, tap send to finish, trash to cancel ----
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recording = useAudioRecorderState(recorder);

  const startRecording = async () => {
    const { granted } = await AudioModule.requestRecordingPermissionsAsync();
    if (!granted) return Alert.alert("Microphone is off", "Allow microphone access in your phone settings.");
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
  };

  const stopRecording = async (shouldSend) => {
    await recorder.stop();
    const uri = recorder.uri;
    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
      shouldRouteThroughEarpiece: false,
      interruptionMode: "mixWithOthers",
    });
    if (shouldSend && uri) sendFile("audio", uri, "voice.m4a", "audio/mp4");
  };

  // ---- screen ----
  const mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
  const hasText = text.trim().length > 0;

  // Keep the message bar above the phone's own buttons (back / home / recent), except while the keyboard is open.
  const insets = useSafeAreaInsets();
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => setKeyboardOpen(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior="padding" keyboardVerticalOffset={headerHeight}>
      <FlatList
        inverted // newest at the bottom, no scrolling code needed
        data={[...messages].reverse()}
        keyExtractor={(m) => String(m.id)}
        contentContainerStyle={{ paddingVertical: 8 }}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <MessageBubble message={item} mine={item.sender === user.id} read={item.id <= status.readUpTo} onOpenImage={setBigImage} />
        )}
        ListFooterComponent={
          messages.length === 0 && (
            <Text style={{ color: c.subtext, textAlign: "center", marginVertical: 30 }}>
              Say hello to {other.name} 👋
            </Text>
          )
        }
      />

      <View style={{ backgroundColor: c.card, paddingBottom: keyboardOpen ? 0 : insets.bottom }}>
        {recording.isRecording ? (
          <View style={{ flexDirection: "row", alignItems: "center", padding: 10, backgroundColor: c.card }}>
            <Pressable onPress={() => stopRecording(false)} hitSlop={10}>
              <Ionicons name="trash-outline" size={26} color={c.danger} />
            </Pressable>
            <Text style={{ flex: 1, color: c.text, marginLeft: 14, fontSize: 16 }}>
              <Text style={{ color: c.danger }}>● </Text>
              Recording {mmss(recording.durationMillis)}
            </Text>
            <Pressable onPress={() => stopRecording(true)} style={{ backgroundColor: c.primary, width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="send" size={20} color={c.onPrimary} />
            </Pressable>
          </View>
        ) : (
          <View style={{ flexDirection: "row", alignItems: "flex-end", padding: 8, backgroundColor: c.card }}>
            <Pressable onPress={() => setShowEmoji(!showEmoji)} hitSlop={6} style={{ padding: 8 }}>
              <Ionicons name={showEmoji ? "keypad-outline" : "happy-outline"} size={26} color={c.subtext} />
            </Pressable>
            <TextInput
              value={text}
              onChangeText={setText}
              onFocus={() => setShowEmoji(false)}
              placeholder="Message"
              placeholderTextColor={c.subtext}
              multiline
              style={{ flex: 1, maxHeight: 110, backgroundColor: c.input, color: c.text, borderRadius: 20, paddingHorizontal: 14, paddingTop: 9, paddingBottom: 9, fontSize: 16 }}
            />
            <Pressable onPress={attachPhoto} hitSlop={6} style={{ padding: 8 }}>
              <Ionicons name="image-outline" size={26} color={c.subtext} />
            </Pressable>
            <Pressable
              onPress={hasText ? sendText : startRecording}
              disabled={sending}
              style={{ backgroundColor: c.primary, width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", opacity: sending ? 0.6 : 1 }}
            >
              <Ionicons name={hasText ? "send" : "mic"} size={20} color={c.onPrimary} />
            </Pressable>
          </View>
        )}

        {showEmoji && <EmojiPanel onPick={(emoji) => setText((t) => t + emoji)} />}
      </View>
      <ImageViewer uri={bigImage} onClose={() => setBigImage(null)} />
    </KeyboardAvoidingView>
  );
}
