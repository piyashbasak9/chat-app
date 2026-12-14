// Ringtone (someone calls you), ringback tone (you call someone) and the message sound. One looping sound at a time.
import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { Vibration } from "react-native";

const FILES = {
  ringtone: require("../assets/sounds/ringtone.wav"),
  ringback: require("../assets/sounds/ringback.wav"),
  message: require("../assets/sounds/message.wav"),
};

let looping = null; // the ringtone / ringback that is playing now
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

// Single short pulses on an interval work reliably on all Android and iOS phones (unlike repeating waveform patterns).
function startVibration() {
  stopVibration();
  const pulse = () => {
    try {
      Vibration.vibrate(600);
    } catch {}
  };
  pulse();
  vibrateTimer = setInterval(pulse, 1600);
}

function stopVibration() {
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
  stopVibration();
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

// Someone is calling me: bundled ringtone on the speaker + steady vibration.
export async function startRingtone() {
  stopRinging();
  const token = ringToken;
  startVibration();
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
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

// A new message arrived in the chat I am reading: short sound and a small buzz.
export function playMessageSound() {
  try {
    Vibration.vibrate(120);
    const player = createAudioPlayer(FILES.message);
    player.volume = 1;
    player.play();
    setTimeout(() => destroy(player), 2000);
  } catch {}
}
