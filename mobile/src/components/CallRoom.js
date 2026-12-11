// The live part of a call: connects to LiveKit, shows the video, and has the mute / camera / hang up buttons.
// LiveKit has native code that is not inside Expo Go, so only CallScreen loads this file (on a real build).
import { Ionicons } from "@expo/vector-icons";
import { AudioSession, VideoView, registerGlobals } from "@livekit/react-native";
import { Room, RoomEvent, Track } from "livekit-client";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Avatar } from "./ui";
import { startRingback, stopRinging } from "../sounds";

registerGlobals();

const REFRESH_EVENTS = [
  RoomEvent.ParticipantConnected,
  RoomEvent.TrackSubscribed,
  RoomEvent.TrackUnsubscribed,
  RoomEvent.LocalTrackPublished,
  RoomEvent.LocalTrackUnpublished,
  RoomEvent.TrackMuted,
  RoomEvent.TrackUnmuted,
];

function RoundButton({ icon, onPress, color = "rgba(255,255,255,0.2)" }) {
  return (
    <Pressable onPress={onPress} style={{ width: 62, height: 62, borderRadius: 31, backgroundColor: color, alignItems: "center", justifyContent: "center", marginHorizontal: 12 }}>
      <Ionicons name={icon} size={28} color="#fff" />
    </Pressable>
  );
}

export default function CallRoom({ url, token, video, other, calling, onEnd }) {
  const insets = useSafeAreaInsets();
  const room = useRef(new Room()).current;
  const [joined, setJoined] = useState(false); // the other person is in the room
  const [remoteVideo, setRemoteVideo] = useState(null);
  const [localVideo, setLocalVideo] = useState(null);
  const [muted, setMuted] = useState(false);
  const [cameraOn, setCameraOn] = useState(video);
  const [seconds, setSeconds] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const refresh = () => {
      const [person] = [...room.remoteParticipants.values()];
      setJoined(!!person);
      setRemoteVideo(person?.getTrackPublication(Track.Source.Camera)?.videoTrack || null);
      setLocalVideo(room.localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack || null);
    };
    REFRESH_EVENTS.forEach((event) => room.on(event, refresh));
    room.on(RoomEvent.ParticipantDisconnected, onEnd); // a call has two people: when one leaves, it is over
    room.on(RoomEvent.Disconnected, onEnd);

    (async () => {
      try {
        await AudioSession.startAudioSession();
        await room.connect(url, token);
        await room.localParticipant.setMicrophoneEnabled(true);
        if (video) await room.localParticipant.setCameraEnabled(true);
        refresh();
      } catch {
        setFailed(true);
      }
    })();

    return () => {
      room.removeAllListeners();
      room.disconnect();
      AudioSession.stopAudioSession();
    };
  }, []);

  // The caller hears "ringing…" until the other person joins.
  useEffect(() => {
    if (!calling || joined) return;
    startRingback();
    return stopRinging;
  }, [joined]);

  // Count the call time once the other person has joined.
  useEffect(() => {
    if (!joined) return;
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [joined]);

  const toggleMute = async () => {
    await room.localParticipant.setMicrophoneEnabled(muted); // muted now -> turn the microphone back on
    setMuted(!muted);
  };
  const toggleCamera = async () => {
    await room.localParticipant.setCameraEnabled(!cameraOn);
    setCameraOn(!cameraOn);
  };

  const statusText = failed ? "Could not connect" : joined ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "Calling…";
  return (
    <View style={{ flex: 1, backgroundColor: "#111" }}>
      {remoteVideo ? (
        <VideoView videoTrack={remoteVideo} objectFit="cover" style={{ flex: 1 }} />
      ) : (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <Avatar uri={other.avatar} name={other.name} size={130} />
          <Text style={{ color: "#fff", fontSize: 26, fontWeight: "700", marginTop: 20 }}>{other.name}</Text>
          <Text style={{ color: "#bbb", fontSize: 16, marginTop: 8 }}>{statusText}</Text>
        </View>
      )}

      {remoteVideo && (
        <Text style={{ position: "absolute", top: insets.top + 12, alignSelf: "center", color: "#fff", fontSize: 16, fontWeight: "600" }}>
          {other.name} · {statusText}
        </Text>
      )}
      {localVideo && cameraOn && (
        <VideoView
          videoTrack={localVideo}
          mirror
          objectFit="cover"
          style={{ position: "absolute", top: insets.top + 40, right: 14, width: 100, height: 140, borderRadius: 12, overflow: "hidden" }}
        />
      )}

      <View style={{ position: "absolute", bottom: insets.bottom + 30, left: 0, right: 0, flexDirection: "row", justifyContent: "center" }}>
        <RoundButton icon={muted ? "mic-off" : "mic"} onPress={toggleMute} />
        {video && <RoundButton icon={cameraOn ? "videocam" : "videocam-off"} onPress={toggleCamera} />}
        <RoundButton icon="call" onPress={onEnd} color="#E53935" />
      </View>
    </View>
  );
}
