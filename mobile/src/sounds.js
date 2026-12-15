// Native phone ringtone, native notification sound, ringback tone, and ringer-mode-aware alerts.
import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { Vibration } from "react-native";
import CgramNative from "../modules/cgram-native";

const FILES = {
  ringtone: require("../assets/sounds/ringtone.wav"),
  ringback: require("../assets/sounds/ringback.wav"),
  message: require("../assets/sounds/message.wav"),
};

let looping = null; // the expo-audio ringtone / ringback playing now
let vibrateTimer = null;
let ringToken = 0; // bumped on every start/stop so an async start never plays after stopRinging()

function destroy(player) {
  if (!player) return;
  try {
    player.loop = false;
  } catch {}
  try {
    player.pause();
  } catch {}
  try {
    player.remove();
  } catch {}
  try {
    player.release?.();
  } catch {}
}

function startFallbackVibration() {
  stopFallbackVibration();
  const pulse = () => {
    try {
      Vibration.vibrate(600);
    } catch {}
  };
  pulse();
  vibrateTimer = setInterval(pulse, 1600);
}

function stopFallbackVibration() {
  if (vibrateTimer) {
    clearInterval(vibrateTimer);
    vibrateTimer = null;
  }
  try {
    Vibration.cancel();
  } catch {}
}

function startLoop(source, options) {
  const player = createAudioPlayer(source, options);
  player.loop = true;
  player.volume = 1;
  player.play();
  return player;
}

export function stopRinging() {
  ringToken++;
  try {
    CgramNative?.stopRingtone?.();
  } catch {}
  stopFallbackVibration();
  destroy(looping);
  looping = null;
}

// Run before LiveKit starts its audio session so expo-audio never steals audio focus or forces the speaker on.
export async function prepareCallAudio(useSpeaker) {
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: "mixWithOthers",
      shouldRouteThroughEarpiece: !useSpeaker,
      allowsRecording: false,
    });
  } catch {}
}

// Run when a call ends so voice messages and notifications go back to normal speaker playback.
export async function resetCallAudio() {
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: "mixWithOthers",
      shouldRouteThroughEarpiece: false,
      allowsRecording: false,
    });
  } catch {}
}

// Someone is calling me: use the phone's own native ringtone + native ringer mode (normal / vibrate / silent).
export async function startRingtone() {
  stopRinging();
  const token = ringToken;
  try {
    if (CgramNative?.startRingtone?.()) return; // Android native RingtoneManager + Vibrator handled it
  } catch {}

  // Fallback for iOS and Expo Go: obey silent/vibrate mode (playsInSilentMode: false).
  startFallbackVibration();
  try {
    await setAudioModeAsync({
      playsInSilentMode: false,
      interruptionMode: "mixWithOthers",
      shouldRouteThroughEarpiece: false,
      allowsRecording: false,
    });
    if (ringToken !== token) return;
    looping = startLoop(FILES.ringtone);
  } catch {}
}

// I am calling someone: the "ringing…" sound until they answer.
// Does not touch setAudioModeAsync so LiveKit keeps control of earpiece / speaker routing.
export function startRingback() {
  stopRinging();
  try {
    looping = startLoop(FILES.ringback, { keepAudioSessionActive: true });
  } catch {}
}

// Light native haptic feedback for send, swipe-reply, long-press, and reactions.
export function haptic(style = "light") {
  try {
    CgramNative?.haptic?.(style);
  } catch {}
}

export function copyText(text) {
  try {
    return !!CgramNative?.copyToClipboard?.(String(text || ""));
  } catch {
    return false;
  }
}

// A new message arrived in the chat I am reading: phone's native notification sound, obeying silent / vibrate mode.
export async function playMessageSound() {
  try {
    if (CgramNative?.playNotification?.()) return; // native notification sound + native ringer mode
  } catch {}

  // Fallback (Expo Go): obey phone's silent/vibrate mode so vibrate mode only vibrates.
  try {
    await setAudioModeAsync({
      playsInSilentMode: false,
      interruptionMode: "mixWithOthers",
      shouldRouteThroughEarpiece: false,
      allowsRecording: false,
    });
    Vibration.vibrate(120);
    const player = createAudioPlayer(FILES.message);
    player.volume = 1;
    player.play();
    setTimeout(() => destroy(player), 2000);
  } catch {}
}
