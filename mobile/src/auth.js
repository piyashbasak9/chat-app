// Who is logged in. Screens use: const { user, signIn, signOut, refreshUser } = useAuth();
import { createContext, useContext, useEffect, useState } from "react";
import { api, loadToken, saveToken, setLoggedOutHandler } from "./api";
import { registerForPush, resetPushState } from "./notifications";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = async () => setUser(await api("/me/"));

  const signIn = async (token) => {
    await saveToken(token);
    await refreshUser();
    registerForPush(); // ask for notification permission and tell the server
  };

  const signOut = async () => {
    try {
      await api("/auth/logout/", { method: "POST" });
    } catch {}
    resetPushState();
    await saveToken(null);
    setUser(null);
  };

  useEffect(() => {
    setLoggedOutHandler(() => {
      saveToken(null);
      setUser(null);
    });
    (async () => {
      // Stay logged in: only a rejected token (the server answers 401) logs you out.
      // The free server sleeps when idle and needs up to a minute to wake up, so keep trying.
      if (await loadToken()) {
        for (let attempt = 0; attempt < 15; attempt++) {
          try {
            await refreshUser();
            registerForPush();
            break;
          } catch {
            if (!(await loadToken())) break; // the token was rejected, so we are logged out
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
