// Push & local notifications: Channels (Messages, Groups, Calls), inline actions (Reply, Mark read, Mute, Call back), badges, grouping, in-app banners.
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import CgramNative from "../modules/cgram-native";
import { api } from "./api";

const PREFS_KEY = "cgram:notif_prefs";

let openConversationId = null;
let remotePushReady = false;
let setupDone = false;
let prefs = { hidePreview: false };
const bannerListeners = new Set();

export const setOpenConversation = (id) => {
  openConversationId = id;
  try {
    CgramNative?.setOpenConversation?.(id ? Number(id) : 0);
  } catch {}
  if (id) clearChatNotifications(id);
};
export const getOpenConversation = () => openConversationId;
export const hasRemotePush = () => remotePushReady;
export const resetPushState = () => (remotePushReady = false);
export const getNotificationPrefs = () => ({ ...prefs });

export async function loadNotificationPrefs() {
  try {
    const raw = await AsyncStorage.getItem(PREFS_KEY);
    if (raw) prefs = { ...prefs, ...JSON.parse(raw) };
    CgramNative?.setNotificationHidePreview?.(!!prefs.hidePreview);
  } catch {}
  return { ...prefs };
}

export async function saveNotificationPrefs(patch) {
  prefs = { ...prefs, ...patch };
  try {
    await AsyncStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    CgramNative?.setNotificationHidePreview?.(!!prefs.hidePreview);
  } catch {}
  return { ...prefs };
}

export function subscribeInAppBanner(fn) {
  bannerListeners.add(fn);
  return () => bannerListeners.delete(fn);
}

export function emitInAppBanner(payload) {
  const safeBody = prefs.hidePreview ? "New message" : payload.body;
  bannerListeners.forEach((fn) => fn({ ...payload, body: safeBody }));
}

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const data = notification.request.content.data;
    const here = data?.conversation_id && data.conversation_id === openConversationId;
    const ringingInApp = data?.type === "call";
    if (!here && !ringingInApp && data?.conversation_id) {
      // Show sleek in-app banner when user is on another screen inside the app.
      emitInAppBanner({
        conversationId: data.conversation_id,
        messageId: data.message_id || null,
        title: notification.request.content.title || data.sender_name || "New message",
        body: notification.request.content.body || "",
        avatar: data.sender_avatar || null,
        other: { id: data.sender_id, name: data.sender_name || "Chat", avatar: data.sender_avatar || null },
      });
    }
    return {
      // Foreground messages already show the sleek InAppBanner, so skip redundant OS banner while keeping sound.
      shouldShowBanner: !here && !ringingInApp && !data?.conversation_id,
      shouldShowList: !here && !data?.conversation_id,
      shouldPlaySound: !here && !ringingInApp,
      shouldSetBadge: false,
    };
  },
});

async function setupChannelsAndCategories() {
  if (setupDone) return;
  await loadNotificationPrefs();
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("messages", {
      name: "Messages",
      importance: Notifications.AndroidImportance.MAX,
      sound: "default",
      enableVibrate: true,
      vibrationPattern: [0, 250, 200, 250],
    });
    await Notifications.setNotificationChannelAsync("groups", {
      name: "Groups",
      importance: Notifications.AndroidImportance.HIGH,
      sound: "default",
      enableVibrate: true,
      vibrationPattern: [0, 200, 150, 200],
    });
    await Notifications.setNotificationChannelAsync("calls", {
      name: "Calls",
      importance: Notifications.AndroidImportance.MAX,
      sound: "default",
      enableVibrate: true,
      vibrationPattern: [0, 700, 900, 700, 900, 700],
    });
  }
  try {
    await Notifications.setNotificationCategoryAsync("message", [
      {
        identifier: "reply",
        buttonTitle: "Reply",
        textInput: { submitButtonTitle: "Send", placeholder: "Type a reply…" },
        options: { opensAppToForeground: false },
      },
      { identifier: "mark_read", buttonTitle: "Mark as read", options: { opensAppToForeground: false } },
      { identifier: "mute", buttonTitle: "Mute 8h", options: { opensAppToForeground: false } },
    ]);
    await Notifications.setNotificationCategoryAsync("missed_call", [
      { identifier: "call_back", buttonTitle: "Call back", options: { opensAppToForeground: true } },
    ]);
  } catch {}
  setupDone = true;
}

export async function ensureNotificationPermission() {
  await setupChannelsAndCategories();
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted") ({ status } = await Notifications.requestPermissionsAsync());
  return status === "granted";
}

export async function registerForPush() {
  try {
    if (!Device.isDevice) return false;
    const granted = await ensureNotificationPermission();
    if (!granted) return false;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const { data } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    if (!data) return false;
    await api("/me/push-token/", { method: "POST", body: { token: data } });
    remotePushReady = true;
    return true;
  } catch {
    remotePushReady = false;
    return false;
  }
}

export async function showLocalNotification({ title, body, data = {}, channelId = "messages", categoryIdentifier = "message" }) {
  try {
    const granted = await ensureNotificationPermission();
    if (!granted) return;
    const shownBody = prefs.hidePreview ? "New message" : body;
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body: shownBody,
        data,
        sound: "default",
        categoryIdentifier,
      },
      trigger: Platform.OS === "android" ? { channelId } : null,
    });
  } catch {}
}

export async function clearChatNotifications(conversationId) {
  try {
    if (conversationId) CgramNative?.clearChatNotification?.(Number(conversationId));
  } catch {}
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    for (const n of presented) {
      if (n.request?.content?.data?.conversation_id === conversationId) {
        await Notifications.dismissNotificationAsync(n.request.identifier);
      }
    }
  } catch {}
}

export async function setAppBadge(count) {
  try {
    await Notifications.setBadgeCountAsync(Math.max(0, count || 0));
  } catch {}
}

// Handles taps AND inline actions (Reply, Mark as read, Mute 8h, Call back).
export function listenForNotificationTaps({ openChat, callBack }) {
  const handle = async (response) => {
    if (!response) return;
    const actionId = response.actionIdentifier;
    const req = response.notification?.request;
    const d = req?.content?.data || {};

    if (actionId === "reply" && d.conversation_id) {
      const replyText = (response.userText || "").trim();
      if (replyText) {
        await api(`/conversations/${d.conversation_id}/messages/`, { method: "POST", body: { text: replyText } }).catch(() => {});
      }
      await clearChatNotifications(d.conversation_id);
      return;
    }

    if (actionId === "mark_read" && d.conversation_id) {
      await api(`/conversations/${d.conversation_id}/messages/?limit=1`).catch(() => {});
      await clearChatNotifications(d.conversation_id);
      return;
    }

    if (actionId === "mute" && d.conversation_id) {
      await api(`/conversations/${d.conversation_id}/preferences/`, { method: "PATCH", body: { mute: "8h" } }).catch(() => {});
      await clearChatNotifications(d.conversation_id);
      return;
    }

    if (actionId === "call_back" && d.caller_id) {
      callBack?.(d.caller_id, !!d.video);
      return;
    }

    if (d.conversation_id) {
      openChat(
        d.conversation_id,
        { id: d.sender_id || d.caller_id, name: d.sender_name || d.caller_name || "Chat", avatar: d.sender_avatar || null },
        d.message_id || null
      );
    }
  };

  let lastTapKey = "";
  let lastTapAt = 0;
  const openFromNative = (d) => {
    if (!d?.conversation_id) return;
    const key = `${d.conversation_id}:${d.message_id || 0}`;
    const now = Date.now();
    if (key === lastTapKey && now - lastTapAt < 1500) return;
    lastTapKey = key;
    lastTapAt = now;
    openChat(
      Number(d.conversation_id),
      { id: d.sender_id ? Number(d.sender_id) : undefined, name: d.sender_name || "Chat", avatar: d.sender_avatar || null },
      d.message_id ? Number(d.message_id) : null
    );
  };

  try {
    const initialNative = CgramNative?.consumePendingNotificationTap?.();
    if (initialNative) openFromNative(initialNative);
  } catch {}

  let nativeSub = null;
  try {
    nativeSub = CgramNative?.addListener?.("onNotificationTap", (d) => {
      try {
        CgramNative?.consumePendingNotificationTap?.();
      } catch {}
      openFromNative(d);
    });
  } catch {}

  Notifications.getLastNotificationResponseAsync().then(handle).catch(() => {});
  const sub = Notifications.addNotificationResponseReceivedListener(handle);
  return () => {
    sub.remove();
    nativeSub?.remove?.();
  };
}
