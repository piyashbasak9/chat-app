// The live part of a call: connects to LiveKit, shows the video, and has speaker / mute / camera / hang up buttons.
// LiveKit has native code that is not inside Expo Go, so only CallScreen loads this file (on a real build).
import { Ionicons } from "@expo/vector-icons";
import { AndroidAudioTypePresets, AudioSession, VideoView, registerGlobals, setupIOSAudioManagement } from "@livekit/react-native";
import { Room, RoomEvent, Track } from "livekit-client";
import { useEffect, useRef, useState } from "react";
import { PermissionsAndroid, Platform, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import CgramNative from "../../modules/cgram-native";
import { prepareCallAudio, resetCallAudio, startRingback, stopRinging } from "../sounds";
import { Avatar } from "./ui";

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

function RoundButton({ icon, label, onPress, active, color }) {
  const bg = color || (active ? "#fff" : "rgba(255,255,255,0.2)");
  const iconColor = !color && active ? "#111" : "#fff";
  return (
    <View style={{ alignItems: "center", marginHorizontal: 10 }}>
      <Pressable onPress={onPress} style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: bg, alignItems: "center", justifyContent: "center" }}>
        <Ionicons name={icon} size={27} color={iconColor} />
      </Pressable>
      <Text style={{ color: "#ddd", fontSize: 12, marginTop: 6 }}>{label}</Text>
    </View>
  );
}

async function requestCallPermissions(needCamera) {
  if (Platform.OS !== "android") return { audio: true, camera: true };
  try {
    const perms = [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
    if (needCamera) perms.push(PermissionsAndroid.PERMISSIONS.CAMERA);
    const res = await PermissionsAndroid.requestMultiple(perms);
    return {
      audio: res[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] === PermissionsAndroid.RESULTS.GRANTED,
      camera: !needCamera || res[PermissionsAndroid.PERMISSIONS.CAMERA] === PermissionsAndroid.RESULTS.GRANTED,
    };
  } catch {
    return { audio: true, camera: true };
  }
}

async function applySpeaker(on) {
  try {
    if (Platform.OS === "ios") {
      await AudioSession.setAppleAudioConfiguration({
        audioCategory: "playAndRecord",
        audioCategoryOptions: on
          ? ["mixWithOthers", "allowBluetooth", "allowBluetoothA2DP", "allowAirPlay", "defaultToSpeaker"]
          : ["mixWithOthers", "allowBluetooth", "allowBluetoothA2DP", "allowAirPlay"],
        audioMode: on ? "videoChat" : "voiceChat",
      });
      await AudioSession.selectAudioOutput(on ? "force_speaker" : "default");
    } else if (on) {
      await AudioSession.selectAudioOutput("speaker");
    } else {
      const outputs = await AudioSession.getAudioOutputs().catch(() => []);
      const target = ["bluetooth", "headset", "earpiece"].find((o) => outputs.includes(o)) || "earpiece";
      await AudioSession.selectAudioOutput(target);
    }
  } catch {}
}

export default function CallRoom({ url, token, video, other, calling, onEnd }) {
  const insets = useSafeAreaInsets();
  const room = useRef(new Room()).current;
  const [joined, setJoined] = useState(false); // the other person is in the room
  const [audioReady, setAudioReady] = useState(false);
  const [remoteVideo, setRemoteVideo] = useState(null);
  const [localVideo, setLocalVideo] = useState(null);
  const [speaker, setSpeaker] = useState(video); // video call starts on speaker; audio call starts on earpiece
  const [muted, setMuted] = useState(false);
  const [cameraOn, setCameraOn] = useState(video);
  const [seconds, setSeconds] = useState(0);
  const [failed, setFailed] = useState(false);
  const speakerRef = useRef(video);
  const speakerTouched = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      const [person] = [...room.remoteParticipants.values()];
      if (person) stopRinging();
      setJoined(!!person);
      setRemoteVideo(person?.getTrackPublication(Track.Source.Camera)?.videoTrack || null);
      setLocalVideo(room.localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack || null);
    };
    REFRESH_EVENTS.forEach((event) => room.on(event, refresh));
    room.on(RoomEvent.ParticipantDisconnected, onEnd); // a call has two people: when one leaves, it is over
    room.on(RoomEvent.Disconnected, onEnd);

    (async () => {
      try {
        const perms = await requestCallPermissions(video);
        if (cancelled) return;

        await prepareCallAudio(video);
        if (Platform.OS === "ios") setupIOSAudioManagement(video);
        await AudioSession.configureAudio({
          android: {
            preferredOutputList: video
              ? ["bluetooth", "headset", "speaker", "earpiece"]
              : ["bluetooth", "headset", "earpiece", "speaker"],
            audioTypeOptions: AndroidAudioTypePresets.communication,
          },
          ios: { defaultOutput: video ? "speaker" : "earpiece" },
        });
        await AudioSession.startAudioSession();
        if (cancelled) {
          AudioSession.stopAudioSession();
          return;
        }
        setAudioReady(true);

        await room.connect(url, token);
        if (cancelled) {
          room.disconnect();
          AudioSession.stopAudioSession();
          return;
        }
        if (perms.audio) {
          await room.localParticipant.setMicrophoneEnabled(true).catch(() => {});
        } else {
          setMuted(true);
        }
        if (video) {
          if (perms.camera) {
            try {
              await room.localParticipant.setCameraEnabled(true);
            } catch {
              setCameraOn(false);
            }
          } else {
            setCameraOn(false);
          }
        }
        if (cancelled) {
          room.disconnect();
          AudioSession.stopAudioSession();
          return;
        }

        if (speakerTouched.current) {
          await applySpeaker(speakerRef.current);
        } else if (Platform.OS === "android") {
          const outputs = await AudioSession.getAudioOutputs().catch(() => []);
          if (!outputs.includes("bluetooth") && !outputs.includes("headset")) {
            await applySpeaker(video);
          }
        }
        refresh();
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      stopRinging();
      room.removeAllListeners();
      room.disconnect();
      AudioSession.stopAudioSession();
      resetCallAudio();
    };
  }, []);

  // The caller hears "ringing…" until the other person answers or joins.
  useEffect(() => {
    if (!audioReady || !calling || joined || failed) {
      stopRinging();
      return;
    }
    startRingback();
    return stopRinging;
  }, [audioReady, calling, joined, failed]);

  // Turn the screen off automatically when held to the ear (only in earpiece mode; disabled when speaker is on).
  useEffect(() => {
    try {
      CgramNative?.setProximitySensorEnabled?.(!speaker);
    } catch {}
    return () => {
      try {
        CgramNative?.setProximitySensorEnabled?.(false);
      } catch {}
    };
  }, [speaker]);

  // Count the call time once the other person has joined.
  useEffect(() => {
    if (!joined) return;
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [joined]);

  const toggleSpeaker = async () => {
    const next = !speaker;
    speakerTouched.current = true;
    speakerRef.current = next;
    setSpeaker(next);
    await applySpeaker(next);
  };
  const toggleMute = async () => {
    await room.localParticipant.setMicrophoneEnabled(muted); // muted now -> turn the microphone back on
    setMuted(!muted);
  };
  const toggleCamera = async () => {
    const next = !cameraOn;
    if (next) {
      const perms = await requestCallPermissions(true);
      if (!perms.camera) return;
    }
    try {
      await room.localParticipant.setCameraEnabled(next);
      setCameraOn(next);
      setLocalVideo(room.localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack || null);
    } catch {}
  };

  const statusText = failed
    ? "Could not connect"
    : joined
      ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
      : calling
        ? "Calling…"
        : "Connecting…";
  return (
    <View style={{ flex: 1, backgroundColor: "#111" }}>
      {remoteVideo ? (
        <VideoView videoTrack={remoteVideo} objectFit="cover" zOrder={0} style={{ flex: 1 }} />
      ) : (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <Avatar uri={other.avatar} name={other.name} size={130} />
          <Text style={{ color: "#fff", fontSize: 26, fontWeight: "700", marginTop: 20 }}>{other.name}</Text>
          <Text style={{ color: "#bbb", fontSize: 16, marginTop: 8 }}>{statusText}</Text>
        </View>
      )}

      {remoteVideo && (
        <Text style={{ position: "absolute", top: insets.top + 12, alignSelf: "center", color: "#fff", fontSize: 16, fontWeight: "600", zIndex: 20 }}>
          {other.name} · {statusText}
        </Text>
      )}
      {localVideo && cameraOn && (
        <View
          style={{
            position: "absolute",
            top: insets.top + 44,
            right: 14,
            width: 104,
            height: 144,
            borderRadius: 12,
            overflow: "hidden",
            backgroundColor: "#000",
            borderWidth: 1.5,
            borderColor: "rgba(255,255,255,0.35)",
            zIndex: 10,
            elevation: 10,
          }}
        >
          <VideoView
            key={`${localVideo.sid || "local"}-${remoteVideo ? 1 : 0}`}
            videoTrack={localVideo}
            mirror
            objectFit="cover"
            zOrder={1}
            style={{ flex: 1 }}
          />
        </View>
      )}

      <View style={{ position: "absolute", bottom: insets.bottom + 26, left: 0, right: 0, flexDirection: "row", justifyContent: "center", zIndex: 20 }}>
        <RoundButton icon={speaker ? "volume-high" : "volume-medium"} label="Speaker" active={speaker} onPress={toggleSpeaker} />
        <RoundButton icon={muted ? "mic-off" : "mic"} label="Mute" active={muted} onPress={toggleMute} />
        {video && <RoundButton icon={cameraOn ? "videocam" : "videocam-off"} label="Camera" active={!cameraOn} onPress={toggleCamera} />}
        <RoundButton icon="call" label="End" onPress={onEnd} color="#E53935" />
      </View>
    </View>
  );
}
