// Ringtone (someone calls you), ringback tone (you call someone) and the message sound. One looping sound at a time.
import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { Platform, Vibration } from "react-native";

const FILES = {
  ringtone: require("../assets/sounds/ringtone.wav"),
  ringback: require("../assets/sounds/ringback.wav"),
  message: require("../assets/sounds/message.wav"),
};
const PHONE_RINGTONE = "content://settings/system/ringtone"; // Android's address for the ringtone chosen in the phone's settings

let looping = null; // the ringtone / ringback that is playing now

function play(source, loop) {
  const player = createAudioPlayer(source);
  player.loop = loop;
  player.play();
  return player;
}

export function stopRinging() {
  Vibration.cancel();
  try {
    looping?.remove();
  } catch {}
  looping = null;
}

// Someone is calling me: the phone's own ringtone (our tune if it cannot be opened) and vibration.
export async function startRingtone() {
  stopRinging();
  try {
    await setAudioModeAsync({ playsInSilentMode: true });
    Vibration.vibrate([0, 700, 900], true);
    const player = play(Platform.OS === "android" ? PHONE_RINGTONE : FILES.ringtone, true);
    looping = player;
    setTimeout(() => {
      if (looping === player && !player.playing) {
        player.replace(FILES.ringtone);
        player.play();
      }
    }, 1500);
  } catch {}
}

// I am calling someone: the "ringing…" sound until they answer.
export async function startRingback() {
  stopRinging();
  try {
    await setAudioModeAsync({ playsInSilentMode: true });
    looping = play(FILES.ringback, true);
  } catch {}
}

// A new message arrived in the chat I am reading: short sound and a small buzz.
export function playMessageSound() {
  try {
    Vibration.vibrate(120);
    const player = createAudioPlayer(FILES.message);
    player.play();
    setTimeout(() => player.remove(), 2000);
  } catch {}
}
