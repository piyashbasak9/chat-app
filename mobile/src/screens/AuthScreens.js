// Login, register, email verification and forgot-password. All the screens you see before logging in.
import { useState } from "react";
import { Alert, Image, KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import { api } from "../api";
import { useAuth } from "../auth";
import GoogleButton, { googleIsSetUp } from "../components/GoogleButton";
import { Button, Input, Label, PasswordInput } from "../components/ui";
import { useTheme } from "../theme";
import { getErrorMessage } from "../utils";

function AuthLayout({ title, subtitle, children }) {
  const { c } = useTheme();
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 24 }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Image source={require("../../assets/logo-mark.png")} style={{ width: 52, height: 47 }} />
          <Text style={{ fontSize: 34, fontWeight: "800", color: c.text, marginLeft: 10 }}>Cgram</Text>
        </View>
        <Text style={{ fontSize: 22, fontWeight: "700", color: c.text, marginTop: 24 }}>{title}</Text>
        <Text style={{ color: c.subtext, marginTop: 4, marginBottom: 10 }}>{subtitle}</Text>
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Link({ text, onPress }) {
  const { c } = useTheme();
  return (
    <Text onPress={onPress} style={{ color: c.primary, textAlign: "center", marginTop: 18, fontWeight: "600" }}>
      {text}
    </Text>
  );
}

// Runs an async action, shows a spinner state and any error as an alert.
function useAction() {
  const [loading, setLoading] = useState(false);
  const run = async (fn) => {
    setLoading(true);
    try {
      await fn();
    } catch (e) {
      Alert.alert("Oops", getErrorMessage(e));
    }
    setLoading(false);
  };
  return [loading, run];
}

export function LoginScreen({ navigation }) {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, run] = useAction();

  const login = () =>
    run(async () => {
      try {
        const { token } = await api("/auth/login/", { method: "POST", body: { email, password } });
        await signIn(token);
      } catch (e) {
        if (e.message.includes("verify")) navigation.navigate("Verify", { email }); // account exists but is not verified
        else throw e;
      }
    });

  const loginWithGoogle = (idToken) =>
    run(async () => {
      const { token } = await api("/auth/google/", { method: "POST", body: { id_token: idToken } });
      await signIn(token);
    });

  return (
    <AuthLayout title="Welcome back" subtitle="Log in to keep chatting">
      <Label>Email</Label>
      <Input value={email} onChangeText={setEmail} keyboardType="email-address" placeholder="you@example.com" />
      <Label>Password</Label>
      <PasswordInput value={password} onChangeText={setPassword} placeholder="Your password" />
      <Text onPress={() => navigation.navigate("Forgot")} style={{ color: "#6B7280", textAlign: "right", marginTop: 10 }}>
        Forgot password?
      </Text>
      <Button title="Log in" onPress={login} loading={loading} style={{ marginTop: 20 }} />
      {googleIsSetUp && (
        <View style={{ marginTop: 14 }}>
          <GoogleButton onIdToken={loginWithGoogle} loading={loading} />
        </View>
      )}
      <Link text="New here? Create an account" onPress={() => navigation.navigate("Register")} />
    </AuthLayout>
  );
}

export function RegisterScreen({ navigation }) {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, run] = useAction();

  const register = () =>
    run(async () => {
      await api("/auth/register/", { method: "POST", body: { email, password } });
      navigation.navigate("Verify", { email });
    });

  const loginWithGoogle = (idToken) =>
    run(async () => {
      const { token } = await api("/auth/google/", { method: "POST", body: { id_token: idToken } });
      await signIn(token);
    });

  return (
    <AuthLayout title="Create your account" subtitle="We'll email you a code to confirm it's you">
      <Label>Email</Label>
      <Input value={email} onChangeText={setEmail} keyboardType="email-address" placeholder="you@example.com" />
      <Label>Password (at least 8 characters)</Label>
      <PasswordInput value={password} onChangeText={setPassword} placeholder="Choose a password" />
      <Button title="Send verification code" onPress={register} loading={loading} style={{ marginTop: 24 }} />
      {googleIsSetUp && (
        <View style={{ marginTop: 14 }}>
          <GoogleButton onIdToken={loginWithGoogle} loading={loading} />
        </View>
      )}
      <Link text="I already have an account" onPress={() => navigation.navigate("Login")} />
    </AuthLayout>
  );
}

export function VerifyScreen({ route }) {
  const { email } = route.params;
  const { signIn } = useAuth();
  const [code, setCode] = useState("");
  const [loading, run] = useAction();

  const verify = () =>
    run(async () => {
      const { token } = await api("/auth/verify/", { method: "POST", body: { email, code: code.trim() } });
      await signIn(token); // verified and logged in
    });
  const resend = () =>
    run(async () => {
      await api("/auth/resend-code/", { method: "POST", body: { email } });
      Alert.alert("Sent", "A new code is on its way.");
    });

  return (
    <AuthLayout title="Check your email" subtitle={`We sent a 6 digit code to ${email}`}>
      <Label>Verification code</Label>
      <Input value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} placeholder="123456" style={{ fontSize: 24, letterSpacing: 6, textAlign: "center" }} />
      <Button title="Verify" onPress={verify} loading={loading} style={{ marginTop: 24 }} />
      <Link text="Send the code again" onPress={resend} />
    </AuthLayout>
  );
}

export function ForgotScreen({ navigation }) {
  const [step, setStep] = useState(1); // 1 = ask for email, 2 = enter code + new password
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [loading, run] = useAction();

  const sendCode = () =>
    run(async () => {
      await api("/auth/forgot-password/", { method: "POST", body: { email } });
      setStep(2);
    });
  const reset = () =>
    run(async () => {
      await api("/auth/reset-password/", { method: "POST", body: { email, code: code.trim(), password } });
      Alert.alert("Done", "Your password was changed. Please log in.");
      navigation.navigate("Login");
    });

  return (
    <AuthLayout title="Reset password" subtitle={step === 1 ? "Enter your email and we'll send a code" : `Enter the code we sent to ${email}`}>
      {step === 1 ? (
        <View>
          <Label>Email</Label>
          <Input value={email} onChangeText={setEmail} keyboardType="email-address" placeholder="you@example.com" />
          <Button title="Send code" onPress={sendCode} loading={loading} style={{ marginTop: 24 }} />
        </View>
      ) : (
        <View>
          <Label>Code</Label>
          <Input value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} placeholder="123456" />
          <Label>New password</Label>
          <PasswordInput value={password} onChangeText={setPassword} placeholder="At least 8 characters" />
          <Button title="Change password" onPress={reset} loading={loading} style={{ marginTop: 24 }} />
        </View>
      )}
      <Link text="Back to log in" onPress={() => navigation.navigate("Login")} />
    </AuthLayout>
  );
}
