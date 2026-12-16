// "Continue with Google". Opens the phone's native Google account picker, gets an id_token, then LoginScreen sends it to our server.
import { Alert, Platform } from "react-native";
import { GOOGLE } from "../config";
import { Button } from "./ui";

// The native module does not exist in Expo Go, so load it carefully.
let GoogleSignin = null;
let statusCodes = {};
try {
  ({ GoogleSignin, statusCodes } = require("@react-native-google-signin/google-signin"));
} catch {}

const clientIdForPhone = Platform.OS === "ios" ? GOOGLE.iosClientId : GOOGLE.webClientId;
export const googleIsSetUp = !!(GoogleSignin && GOOGLE.webClientId && clientIdForPhone);

if (googleIsSetUp) {
  GoogleSignin.configure({
    webClientId: GOOGLE.webClientId, // the id_token is made for this id; the server checks it
    iosClientId: GOOGLE.iosClientId || undefined,
  });
}

export default function GoogleButton({ onIdToken, loading, style }) {
  const signIn = async () => {
    try {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      await GoogleSignin.signOut().catch(() => {}); // always show the account picker
      const res = await GoogleSignin.signIn();
      if (res?.type !== "success") return; // user closed the picker
      if (!res.data?.idToken) throw new Error("Google didn't return a sign-in token. Please try again.");
      onIdToken(res.data.idToken);
    } catch (e) {
      if (e?.code === statusCodes.SIGN_IN_CANCELLED || e?.code === statusCodes.IN_PROGRESS) return;
      const message =
        e?.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE
          ? "Google Play Services is not available on this phone."
          : e?.message || "Google sign-in failed. Please try again.";
      Alert.alert("Google sign-in", message);
    }
  };

  return <Button title="Continue with Google" kind="secondary" loading={loading} onPress={signIn} style={style} />;
}
