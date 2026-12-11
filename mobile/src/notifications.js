// Push notifications (Expo's free push service). The server sends one when you get a message.
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { api } from "./api";

// The chat screen that is open right now - we don't pop a banner for it, you're already reading it.
let openConversationId = null;
export const setOpenConversation = (id) => (openConversationId = id);

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const data = notification.request.content.data;
    const here = data?.conversation_id === openConversationId;
    const ringingInApp = data?.type === "call"; // the call screen already rings while the app is open
    return { shouldShowBanner: !here && !ringingInApp, shouldShowList: !here, shouldPlaySound: !here && !ringingInApp, shouldSetBadge: false };
  },
});

export async function registerForPush() {
  try {
    if (!Device.isDevice) return; // simulators can't receive push
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("messages", {
        name: "Messages",
        importance: Notifications.AndroidImportance.MAX,
        sound: "default",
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
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") ({ status } = await Notifications.requestPermissionsAsync());
    if (status !== "granted") return;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const { data } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    await api("/me/push-token/", { method: "POST", body: { token: data } });
  } catch {
    // Notifications are a bonus. Never block the app because of them.
  }
}

// Tapping a notification opens that chat.
export function listenForNotificationTaps(openChat) {
  const open = (response) => {
    const d = response?.notification.request.content.data;
    if (d?.conversation_id) openChat(d.conversation_id, { id: d.sender_id, name: d.sender_name || "Chat" });
  };
  Notifications.getLastNotificationResponseAsync().then(open); // app was closed
  const sub = Notifications.addNotificationResponseReceivedListener(open); // app was running
  return () => sub.remove();
}
