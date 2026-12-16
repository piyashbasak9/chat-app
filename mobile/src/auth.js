// Who is logged in. Screens use: const { user, signIn, signOut, refreshUser } = useAuth();
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useContext, useEffect, useState } from "react";
import { api, loadToken, saveToken, setLoggedOutHandler, syncNativeNotificationAuth } from "./api";
import { registerForPush, resetPushState } from "./notifications";
import { flushOutbox } from "./outbox";
import { clearUserCache, hydrateLocalStore } from "./storage";

const ME_KEY = "cgram:me";
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = async () => {
    const me = await api("/me/");
    setUser(me);
    syncNativeNotificationAuth(me?.name || "You");
    AsyncStorage.setItem(ME_KEY, JSON.stringify(me)).catch(() => {});
    return me;
  };

  const signIn = async (token) => {
    await saveToken(token);
    await refreshUser();
    registerForPush();
    flushOutbox();
  };

  const signOut = async () => {
    try {
      await api("/auth/logout/", { method: "POST" });
    } catch {}
    resetPushState();
    await clearUserCache();
    await saveToken(null);
    setUser(null);
  };

  useEffect(() => {
    setLoggedOutHandler(() => {
      resetPushState();
      clearUserCache();
      saveToken(null);
      setUser(null);
    });
    (async () => {
      await hydrateLocalStore();
      if (await loadToken()) {
        // Load cached profile immediately so the app opens instantaneously even when offline.
        try {
          const cachedMe = await AsyncStorage.getItem(ME_KEY);
          if (cachedMe) {
            const parsed = JSON.parse(cachedMe);
            setUser(parsed);
            syncNativeNotificationAuth(parsed?.name || "You");
            setLoading(false);
          }
        } catch {}

        // Refresh from server in background (retries gently if a free server is waking up).
        for (let attempt = 0; attempt < 15; attempt++) {
          try {
            await refreshUser();
            registerForPush();
            flushOutbox();
            break;
          } catch {
            if (!(await loadToken())) break; // 401 rejected token
            await new Promise((resolve) => setTimeout(resolve, 4000));
          }
        }
      }
      setLoading(false);
    })();
  }, []);

  return <AuthContext.Provider value={{ user, loading, signIn, signOut, refreshUser }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
