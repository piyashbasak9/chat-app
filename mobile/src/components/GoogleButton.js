// "Continue with Google". Gets a Google id_token on the phone, then LoginScreen sends it to our server.
import * as Google from "expo-auth-session/providers/google";
import * as WebBrowser from "expo-web-browser";
import { useEffect } from "react";
import { Platform } from "react-native";
import { GOOGLE } from "../config";
import { Button } from "./ui";

WebBrowser.maybeCompleteAuthSession();

// Only show the button when a client id exists for this phone type (the library crashes without it).
const idForThisPhone = Platform.select({ android: GOOGLE.androidClientId, ios: GOOGLE.iosClientId, default: GOOGLE.webClientId });
export const googleIsSetUp = !!idForThisPhone;

export default function GoogleButton({ onIdToken, loading, style }) {
  const [request, response, promptAsync] = Google.useIdTokenAuthRequest(GOOGLE);

  useEffect(() => {
    if (response?.type === "success") onIdToken(response.params.id_token);
  }, [response]);

  return <Button title="Continue with Google" kind="secondary" loading={loading} onPress={() => request && promptAsync()} style={style} />;
}
