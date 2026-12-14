// An audio / video call. The call comes from the server (api "/calls/"): its id, the other person, and the LiveKit address + pass.
// This screen also watches the call on the server, so it closes when the other person declines or hangs up.
import { useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { api } from "../api";
import { stopRinging } from "../sounds";

export default function CallScreen({ route, navigation }) {
  const { call } = route.params;
  const [accepted, setAccepted] = useState(call.status === "accepted");
  const left = useRef(false);

  const leave = (message) => {
    if (left.current) return;
    left.current = true;
    stopRinging();
    if (message) Alert.alert(message);
    navigation.goBack();
  };

  useEffect(() => {
    const watch = setInterval(async () => {
      try {
        const { status } = await api(`/calls/${call.id}/`);
        if (status === "accepted") {
          stopRinging();
          setAccepted(true);
        } else if (status === "declined") leave(`${call.other.name} declined the call.`);
        else if (status === "missed") leave(`${call.other.name} didn't answer.`);
        else if (status === "ended") leave();
      } catch {}
    }, 2000);
    return () => {
      clearInterval(watch);
      stopRinging();
      api(`/calls/${call.id}/`, { method: "POST", body: { action: "end" } }).catch(() => {}); // leaving the screen ends the call
    };
  }, []);

  // Loaded only now: LiveKit's native code does not exist in Expo Go.
  let CallRoom = null;
  try {
    CallRoom = require("../components/CallRoom").default;
  } catch {}
  useEffect(() => {
    if (!CallRoom) leave("Calls don't work in Expo Go. Use the Cgram development app or the installed Cgram.");
  }, []);
  if (!CallRoom) return null;

  return <CallRoom url={call.url} token={call.token} video={call.video} other={call.other} calling={call.status === "ringing" && !accepted} onEnd={() => leave()} />;
}
