import Constants from "expo-constants";

// Address of the Django server.
// Set USE_LOCAL_SERVER to true to talk to the Django server running on your own computer
// (Expo already knows its address, the one in the QR code). Otherwise the app uses the live server.
const USE_LOCAL_SERVER = false;
const LIVE_URL = "https://spark-api-wq6x.onrender.com";
const devHost = Constants.expoConfig?.hostUri?.split(":")[0];
const localUrl = devHost ? `http://${devHost}:8000` : "http://10.0.2.2:8000";
export const API_URL = USE_LOCAL_SERVER ? localUrl : LIVE_URL;

// Sign in with Google. Create OAuth client ids in Google Cloud Console (see README, "Sign in with Google")
// and paste them here. The "Continue with Google" button only shows when the id for your phone type is set.
export const GOOGLE = {
  webClientId: "",
  androidClientId: "",
  iosClientId: "",
};
