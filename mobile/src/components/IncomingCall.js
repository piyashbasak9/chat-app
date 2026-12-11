// The "someone is calling you" popup. Asks the server every 3 seconds whether a call is ringing for me.
import { useEffect, useState } from "react";
import { Alert, Modal, Text, View } from "react-native";
import { api } from "../api";
import { callsSupported } from "../config";
import { startRingtone, stopRinging } from "../sounds";
import { useTheme } from "../theme";
import { getErrorMessage } from "../utils";
import { Avatar, Button } from "./ui";

export default function IncomingCall({ navigationRef }) {
  const { c } = useTheme();
  const [call, setCall] = useState(null);

  useEffect(() => {
    if (!callsSupported) return;
    const look = async () => {
      if (navigationRef.getCurrentRoute()?.name === "Call") return; // already in a call
      try {
        const [ringing] = await api("/calls/incoming/");
        setCall(ringing || null);
      } catch {}
    };
    look();
    const timer = setInterval(look, 3000);
    return () => clearInterval(timer);
  }, []);

  // Ring and buzz the phone while the call is ringing.
  useEffect(() => {
    if (call) startRingtone();
    return stopRinging;
  }, [call?.id]);

  const answer = async (action) => {
    const ringing = call;
    setCall(null);
    try {
      const result = await api(`/calls/${ringing.id}/`, { method: "POST", body: { action } });
      if (action === "accept") navigationRef.navigate("Call", { call: result });
    } catch (e) {
      Alert.alert("Call", getErrorMessage(e));
    }
  };

  return (
    <Modal visible={!!call} transparent animationType="fade" onRequestClose={() => answer("decline")}>
      <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.85)", alignItems: "center", justifyContent: "center", padding: 30 }}>
        {!!call && (
          <>
            <Avatar uri={call.other.avatar} name={call.other.name} size={120} />
            <Text style={{ color: "#fff", fontSize: 26, fontWeight: "700", marginTop: 20 }}>{call.other.name}</Text>
            <Text style={{ color: "#bbb", fontSize: 16, marginTop: 6 }}>Incoming {call.video ? "video" : "audio"} call…</Text>
            <View style={{ flexDirection: "row", marginTop: 50 }}>
              <Button title="Decline" kind="danger" onPress={() => answer("decline")} style={{ width: 130, marginRight: 14 }} />
              <Button title="Answer" onPress={() => answer("accept")} style={{ width: 130 }} />
            </View>
          </>
        )}
      </View>
    </Modal>
  );
}
