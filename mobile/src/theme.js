// Colors: gray, ash, white and a little dark blue. Dark mode follows the phone unless the user picks.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useContext, useEffect, useState } from "react";
import { useColorScheme } from "react-native";

const light = {
  bg: "#F3F4F6",
  card: "#FFFFFF",
  text: "#1B2230",
  subtext: "#6B7280",
  border: "#E2E4E8",
  input: "#ECEEF1",
  primary: "#1F3A5F", // dark blue
  onPrimary: "#FFFFFF",
  bubbleMine: "#1F3A5F",
  onBubbleMine: "#FFFFFF",
  bubbleTheirs: "#FFFFFF",
  online: "#3BB273",
  danger: "#D64545",
};

const dark = {
  bg: "#101318",
  card: "#1A1E26",
  text: "#ECEFF4",
  subtext: "#98A1B0",
  border: "#2A303B",
  input: "#242933",
  primary: "#5B86C4",
  onPrimary: "#FFFFFF",
  bubbleMine: "#2B4A78",
  onBubbleMine: "#FFFFFF",
  bubbleTheirs: "#222731",
  online: "#3BB273",
  danger: "#E86A6A",
};

const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  const system = useColorScheme();
  const [mode, setModeState] = useState("system"); // "system" | "light" | "dark"

  useEffect(() => {
    AsyncStorage.getItem("theme").then((saved) => saved && setModeState(saved));
  }, []);

  const setMode = (m) => {
    setModeState(m);
    AsyncStorage.setItem("theme", m);
  };

  const isDark = mode === "system" ? system === "dark" : mode === "dark";
  return <ThemeContext.Provider value={{ c: isDark ? dark : light, isDark, mode, setMode }}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
