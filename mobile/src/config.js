import Constants from "expo-constants";
import { NativeModules } from "react-native";

// Address of the Django server.
// While you develop with Expo Go (__DEV__ is true) the app talks to the Django server on your own computer
// (Expo already knows its address, the one in the QR code). The installed APK always uses the live server (now your own PC through ngrok: see ./run-public.sh).
// To test Expo Go against the live server, change the next line to: const USE_LOCAL_SERVER = false;
const USE_LOCAL_SERVER = __DEV__;
const LIVE_URL = "https://knee-hamlet-tableware.ngrok-free.dev"; // was "https://spark-api-wq6x.onrender.com" (Render)
const devHost = Constants.expoConfig?.hostUri?.split(":")[0];
const localUrl = devHost ? `http://${devHost}:8000` : "http://10.0.2.2:8000";
export const API_URL = USE_LOCAL_SERVER ? localUrl : LIVE_URL;

// Calls (LiveKit) need native code that Expo Go does not have, so they work only in the installed app / a development build.
export const callsSupported = !!NativeModules.LKRNWebRTCModule; // the same check LiveKit makes: false in Expo Go

// Sign in with Google (Firebase project cgram-4fb31). Android uses the native account picker with the Web client id;
// the server checks the id_token was made for this same id (GOOGLE_CLIENT_IDS in backend/.env).
export const GOOGLE = {
  webClientId: "1053606714087-mk6uapebo2fkdck50enngaf9egng59j6.apps.googleusercontent.com",
  iosClientId: "",
};
