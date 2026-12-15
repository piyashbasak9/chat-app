// Theme: follows the phone's native light/dark setting AND Android 12+ Material You / iOS system accent colors.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useContext, useEffect, useState } from "react";
import { AppState, useColorScheme } from "react-native";
import CgramNative from "../modules/cgram-native";

const defaultLight = {
  bg: "#F3F4F6",
  card: "#FFFFFF",
  text: "#1B2230",
  subtext: "#6B7280",
  border: "#E2E4E8",
  input: "#ECEEF1",
  primary: "#1F3A5F",
  onPrimary: "#FFFFFF",
  bubbleMine: "#1F3A5F",
  onBubbleMine: "#FFFFFF",
  bubbleTheirs: "#FFFFFF",
  online: "#3BB273",
  danger: "#D64545",
};

const defaultDark = {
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

function readNativePalette() {
  try {
    return CgramNative?.getSystemPalette?.() || null;
  } catch {
    return null;
  }
}

const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  const system = useColorScheme();
  const [mode, setModeState] = useState("system"); // "system" | "light" | "dark"
  const [nativePalette, setNativePalette] = useState(readNativePalette);

  useEffect(() => {
    AsyncStorage.getItem("theme").then((saved) => saved && setModeState(saved));
    // Re-read system colors when returning to the app (e.g. if the user changed their Android wallpaper).
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") setNativePalette(readNativePalette());
    });
    return () => sub.remove();
  }, []);

  const setMode = (m) => {
    setModeState(m);
    AsyncStorage.setItem("theme", m);
  };

  const isDark = mode === "system" ? system === "dark" : mode === "dark";
  const base = isDark ? defaultDark : defaultLight;
  const native = isDark ? nativePalette?.dark : nativePalette?.light;
  const c = native ? { ...base, ...native } : base;

  return <ThemeContext.Provider value={{ c, isDark, mode, setMode }}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
