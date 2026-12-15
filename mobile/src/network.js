// Connection state tracker + auto-reconnect banner ("Connecting...", "Waiting for network").
import { useEffect, useState } from "react";
import { Text, View } from "react-native";

let status = "online"; // "online" | "connecting" | "offline"
let failStreak = 0;
const listeners = new Set();
const reconnectHandlers = new Set();

function emit() {
  listeners.forEach((fn) => fn(status));
}

export function getConnectionStatus() {
  return status;
}

export function reportOnline() {
  const wasDown = status !== "online";
  failStreak = 0;
  if (status !== "online") {
    status = "online";
    emit();
  }
  if (wasDown) {
    reconnectHandlers.forEach((fn) => {
      try {
        fn();
      } catch {}
    });
  }
}

export function reportOffline() {
  failStreak++;
  const next = failStreak >= 2 ? "offline" : "connecting";
  if (status !== next) {
    status = next;
    emit();
  }
}

export function onReconnect(fn) {
  reconnectHandlers.add(fn);
  return () => reconnectHandlers.delete(fn);
}

export function useConnectionStatus() {
  const [current, setCurrent] = useState(status);
  useEffect(() => {
    listeners.add(setCurrent);
    setCurrent(status);
    return () => listeners.delete(setCurrent);
  }, []);
  return current;
}

export function ConnectionBanner() {
  const conn = useConnectionStatus();
  if (conn === "online") return null;
  const offline = conn === "offline";
  return (
    <View style={{ backgroundColor: offline ? "#B91C1C" : "#B45309", paddingVertical: 6, paddingHorizontal: 14, alignItems: "center" }}>
      <Text style={{ color: "#FFFFFF", fontSize: 13, fontWeight: "600" }}>
        {offline ? "Waiting for network…" : "Connecting…"}
      </Text>
    </View>
  );
}
