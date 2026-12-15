// Push & local notifications (Expo Push / FCM + native OS channels).
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { api } from "./api";

// The chat screen that is open right now - we don't pop a banner for it, you're already reading it.
let openConversationId = null;
let remotePushReady = false;
let channelsReady = false;

export const setOpenConversation = (id) => (openConversationId = id);
export const getOpenConversation = () => openConversationId;
export const hasRemotePush = () => remotePushReady;
export const resetPushState = () => (remotePushReady = false);

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const data = notification.request.content.data;
    const here = data?.conversation_id === openConversationId;
    const ringingInApp = data?.type === "call"; // IncomingCall modal already rings while the app is open
    return {
      shouldShowBanner: !here && !ringingInApp,
      shouldShowList: !here,
      shouldPlaySound: !here && !ringingInApp,
      shouldSetBadge: false,
    };
  },
});

async function ensureChannelsAndPermission() {
  if (Platform.OS === "android" && !channelsReady) {
    await Notifications.setNotificationChannelAsync("messages", {
      name: "Messages",
      importance: Notifications.AndroidImportance.MAX,
      sound: "default", // uses the phone's own native notification sound and obeys vibrate / silent mode
      enableVibrate: true,
      vibrationPattern: [0, 250, 200, 250],
    });
    await Notifications.setNotificationChannelAsync("calls", {
      name: "Calls",
      importance: Notifications.AndroidImportance.MAX,
      sound: "default",
      enableVibrate: true,
      vibrationPattern: [0, 700, 900, 700, 900, 700],
    });
    channelsReady = true;
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted") ({ status } = await Notifications.requestPermissionsAsync());
  return status === "granted";
}

export async function registerForPush() {
  try {
    if (!Device.isDevice) return; // simulators can't receive push
    const granted = await ensureChannelsAndPermission();
    if (!granted) return;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const { data } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    if (!data) return;
    await api("/me/push-token/", { method: "POST", body: { token: data } });
    remotePushReady = true;
  } catch {
    // Remote push needs Firebase (google-services.json) on Android; local notification fallback keeps working.
    remotePushReady = false;
  }
}

// Show a real native OS notification banner (uses the phone's native sound and respects vibrate / silent mode).
export async function showLocalNotification({ title, body, data = {}, channelId = "messages" }) {
  try {
    const granted = await ensureChannelsAndPermission();
    if (!granted) return;
    await Notifications.scheduleNotificationAsync({
      content: { title, body, data, sound: "default" },
      trigger: Platform.OS === "android" ? { channelId } : null,
    });
  } catch {}
}

// Tapping a message notification opens that chat.
export function listenForNotificationTaps(openChat) {
  const open = (response) => {
    const d = response?.notification.request.content.data;
    if (d?.conversation_id) openChat(d.conversation_id, { id: d.sender_id, name: d.sender_name || "Chat" });
  };
  Notifications.getLastNotificationResponseAsync().then(open); // app was closed
  const sub = Notifications.addNotificationResponseReceivedListener(open); // app was running
  return () => sub.remove();
}
