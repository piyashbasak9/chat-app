import Constants from "expo-constants";

// Address of the Django server (port 8000).
// While developing, Expo already knows this computer's address (the one in the QR code),
// so we reuse it and there is nothing to edit. For a real server, replace the line below
// with its address, e.g. "https://api.myapp.com".
const devHost = Constants.expoConfig?.hostUri?.split(":")[0];
export const API_URL = devHost ? `http://${devHost}:8000` : "http://10.0.2.2:8000";

// Sign in with Google. Create OAuth client ids in Google Cloud Console (see README, "Sign in with Google")
// and paste them here. The "Continue with Google" button only shows when the id for your phone type is set.
export const GOOGLE = {
  webClientId: "",
  androidClientId: "",
  iosClientId: "",
};
