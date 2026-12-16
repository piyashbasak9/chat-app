// Navigation: logged out -> auth screens. Logged in -> 3 tabs (Chats, People, Profile) + chat / call / settings pages + InAppBanner + IncomingCall.
import { Ionicons } from "@expo/vector-icons";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { DefaultTheme, DarkTheme, NavigationContainer, createNavigationContainerRef } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Image, View } from "react-native";

SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ duration: 220, fade: true });
import { SafeAreaProvider } from "react-native-safe-area-context";
import { api } from "./src/api";
import { AuthProvider, useAuth } from "./src/auth";
import InAppBanner from "./src/components/InAppBanner";
import IncomingCall from "./src/components/IncomingCall";
import {
  clearChatNotifications,
  emitInAppBanner,
  getOpenConversation,
  hasRemotePush,
  listenForNotificationTaps,
  registerForPush,
  setAppBadge,
  showLocalNotification,
} from "./src/notifications";
import { ForgotScreen, LoginScreen, RegisterScreen, VerifyScreen } from "./src/screens/AuthScreens";
import CallScreen from "./src/screens/CallScreen";
import ChatScreen from "./src/screens/ChatScreen";
import HomeScreen from "./src/screens/HomeScreen";
import NotificationSettingsScreen from "./src/screens/NotificationSettingsScreen";
import ProfileScreen from "./src/screens/ProfileScreen";
import StarredMessagesScreen from "./src/screens/StarredMessagesScreen";
import UserDetailScreen from "./src/screens/UserDetailScreen";
import UsersScreen from "./src/screens/UsersScreen";
import { ThemeProvider, useTheme } from "./src/theme";

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();
const navigationRef = createNavigationContainerRef();

function MainTabs() {
  const { c } = useTheme();
  const [unread, setUnread] = useState(0);
  const seenUnread = useRef(null);

  useEffect(() => {
    const load = async () => {
      try {
        const chats = await api("/conversations/");
        const total = chats.reduce((sum, chat) => sum + (chat.unread || 0), 0);
        setUnread(total);
        setAppBadge(total);

        if (seenUnread.current) {
          for (const chat of chats) {
            const prev = seenUnread.current[chat.id] || 0;
            // Clear OS notifications if read on another device.
            if (prev > 0 && chat.unread === 0) clearChatNotifications(chat.id);
            // Fire local notification + in-app banner when new unread arrives in an unmuted chat we aren't reading.
            if (!hasRemotePush() && !chat.is_muted && chat.unread > prev && chat.id !== getOpenConversation()) {
              const data = {
                type: "message",
                conversation_id: chat.id,
                message_id: chat.last_message_id || null,
                sender_id: chat.other.id,
                sender_name: chat.other.name,
                sender_avatar: chat.other.avatar || null,
              };
              emitInAppBanner({
                conversationId: chat.id,
                messageId: chat.last_message_id || null,
                title: chat.other.name,
                body: chat.last_message || "New message",
                avatar: chat.other.avatar || null,
                other: chat.other,
              });
              showLocalNotification({
                title: chat.other.name,
                body: chat.last_message || "New message",
                data,
                channelId: "messages",
              });
            }
          }
        }
        seenUnread.current = Object.fromEntries(chats.map((chat) => [chat.id, chat.unread || 0]));
      } catch {}
    };
    load();
    const timer = setInterval(load, 5000);
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        load();
        if (!hasRemotePush()) registerForPush();
      }
    });
    return () => {
      clearInterval(timer);
      appState.remove();
    };
  }, []);

  const icons = { Chats: "chatbubbles", People: "people", Profile: "person-circle" };
  return (
    <Tabs.Navigator
      screenOptions={({ route }) => ({
        headerStyle: { backgroundColor: c.card },
        headerTitleStyle: { color: c.text, fontWeight: "700" },
        tabBarStyle: { backgroundColor: c.card, borderTopColor: c.border },
        tabBarActiveTintColor: c.primary,
        tabBarInactiveTintColor: c.subtext,
        tabBarIcon: ({ color, size }) => <Ionicons name={icons[route.name]} size={size} color={color} />,
      })}
    >
      <Tabs.Screen name="Chats" component={HomeScreen} options={{ tabBarBadge: unread || undefined, tabBarBadgeStyle: { backgroundColor: c.primary, color: c.onPrimary } }} />
      <Tabs.Screen name="People" component={UsersScreen} />
      <Tabs.Screen name="Profile" component={ProfileScreen} />
    </Tabs.Navigator>
  );
}

function Root() {
  const { c } = useTheme();
  const { user, loading } = useAuth();
  const pendingChatRef = useRef(null);
  const authReadyRef = useRef(false);
  authReadyRef.current = Boolean(user && !loading);

  // Tapping a notification opens that exact chat (and scrolls to the new message); Call back starts a call.
  useEffect(
    () =>
      listenForNotificationTaps({
        openChat: (conversationId, other, jumpToMessageId) => {
          if (navigationRef.isReady() && authReadyRef.current) {
            navigationRef.navigate("Chat", { conversationId, other, jumpToMessageId });
          } else {
            pendingChatRef.current = { conversationId, other, jumpToMessageId };
          }
        },
        callBack: async (callerId, video) => {
          if (!navigationRef.isReady()) return;
          try {
            const call = await api("/calls/", { method: "POST", body: { user_id: callerId, video } });
            navigationRef.navigate("Call", { call });
          } catch {}
        },
      }),
    []
  );

  useEffect(() => {
    if (!loading && user && pendingChatRef.current && navigationRef.isReady()) {
      const target = pendingChatRef.current;
      pendingChatRef.current = null;
      navigationRef.navigate("Chat", target);
    }
  }, [user, loading]);

  // Keep native Cgram splash screen up until auth state is hydrated (no blank spinner flash).
  useEffect(() => {
    if (!loading) {
      SplashScreen.hideAsync().catch(() => {});
      return;
    }
    const fallback = setTimeout(() => SplashScreen.hideAsync().catch(() => {}), 3000);
    return () => clearTimeout(fallback);
  }, [loading]);

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, alignItems: "center", justifyContent: "center" }}>
        <Image source={require("./assets/logo-mark.png")} style={{ width: 96, height: 96, marginBottom: 16 }} resizeMode="contain" />
        <ActivityIndicator color={c.primary} />
      </View>
    );
  }

  const header = { headerStyle: { backgroundColor: c.card }, headerTitleStyle: { color: c.text }, headerTintColor: c.primary };

  if (user && !user.name) {
    return (
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Setup">{() => <ProfileScreen setup />}</Stack.Screen>
      </Stack.Navigator>
    );
  }

  return (
    <>
      <Stack.Navigator screenOptions={user ? header : { headerShown: false }}>
        {user ? (
          <>
            <Stack.Screen name="Main" component={MainTabs} options={{ headerShown: false }} />
            <Stack.Screen name="Call" component={CallScreen} options={{ headerShown: false, gestureEnabled: false }} />
            <Stack.Screen name="Chat" component={ChatScreen} options={{ title: "" }} />
            <Stack.Screen name="UserDetail" component={UserDetailScreen} options={{ title: "Profile" }} />
            <Stack.Screen name="NotificationSettings" component={NotificationSettingsScreen} options={{ title: "Notifications & Battery" }} />
            <Stack.Screen name="StarredMessages" component={StarredMessagesScreen} options={{ title: "Starred Messages" }} />
          </>
        ) : (
          <>
            <Stack.Screen name="Login" component={LoginScreen} />
            <Stack.Screen name="Register" component={RegisterScreen} />
            <Stack.Screen name="Verify" component={VerifyScreen} />
            <Stack.Screen name="Forgot" component={ForgotScreen} />
          </>
        )}
      </Stack.Navigator>
      {user && <InAppBanner navigationRef={navigationRef} />}
      {user && <IncomingCall navigationRef={navigationRef} />}
    </>
  );
}

function Themed() {
  const { c, isDark } = useTheme();
  const base = isDark ? DarkTheme : DefaultTheme;
  return (
    <NavigationContainer ref={navigationRef} theme={{ ...base, colors: { ...base.colors, background: c.bg, card: c.card, text: c.text, border: c.border, primary: c.primary } }}>
      <StatusBar style={isDark ? "light" : "dark"} />
      <Root />
    </NavigationContainer>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider>
          <Themed />
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
