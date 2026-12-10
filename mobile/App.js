// Navigation: logged out -> auth screens. Logged in -> 3 tabs (Chats, People, Profile) + chat / user pages.
import { Ionicons } from "@expo/vector-icons";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { DefaultTheme, DarkTheme, NavigationContainer, createNavigationContainerRef } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { api } from "./src/api";
import { AuthProvider, useAuth } from "./src/auth";
import IncomingCall from "./src/components/IncomingCall";
import { listenForNotificationTaps } from "./src/notifications";
import { ForgotScreen, LoginScreen, RegisterScreen, VerifyScreen } from "./src/screens/AuthScreens";
import CallScreen from "./src/screens/CallScreen";
import ChatScreen from "./src/screens/ChatScreen";
import HomeScreen from "./src/screens/HomeScreen";
import ProfileScreen from "./src/screens/ProfileScreen";
import UserDetailScreen from "./src/screens/UserDetailScreen";
import UsersScreen from "./src/screens/UsersScreen";
import { ThemeProvider, useTheme } from "./src/theme";

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();
const navigationRef = createNavigationContainerRef();

function MainTabs() {
  const { c } = useTheme();
  const [unread, setUnread] = useState(0);

  // Number on the Chats tab. Refreshed every 8 seconds.
  useEffect(() => {
    const load = () => api("/unread-count/").then((d) => setUnread(d.unread)).catch(() => {});
    load();
    const timer = setInterval(load, 8000);
    return () => clearInterval(timer);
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

  // Tapping a notification opens the chat.
  useEffect(
    () => listenForNotificationTaps((conversationId, other) => navigationRef.isReady() && navigationRef.navigate("Chat", { conversationId, other })),
    []
  );

  if (loading) return <View style={{ flex: 1, backgroundColor: c.bg, justifyContent: "center" }}><ActivityIndicator color={c.primary} /></View>;

  const header = { headerStyle: { backgroundColor: c.card }, headerTitleStyle: { color: c.text }, headerTintColor: c.primary };

  // Logged in but profile is empty -> ask for it first.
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
