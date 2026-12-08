// Who is logged in. Screens use: const { user, signIn, signOut, refreshUser } = useAuth();
import { createContext, useContext, useEffect, useState } from "react";
import { api, loadToken, saveToken, setLoggedOutHandler } from "./api";
import { registerForPush } from "./notifications";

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
    await saveToken(null);
    setUser(null);
  };

  useEffect(() => {
    setLoggedOutHandler(() => {
      saveToken(null);
      setUser(null);
    });
    (async () => {
      try {
        if (await loadToken()) {
          await refreshUser();
          registerForPush();
        }
      } catch {}
      setLoading(false);
    })();
  }, []);

  return <AuthContext.Provider value={{ user, loading, signIn, signOut, refreshUser }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
