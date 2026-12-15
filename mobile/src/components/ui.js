// Small shared building blocks so every screen looks the same.
import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { ActivityIndicator, Image, Pressable, Text, TextInput, View } from "react-native";
import { useTheme } from "../theme";

export function Button({ title, onPress, loading, kind = "primary", style }) {
  const { c } = useTheme();
  const filled = kind === "primary";
  return (
    <Pressable
      onPress={onPress}
      disabled={loading}
      android_ripple={{ color: filled ? "rgba(255,255,255,0.22)" : c.border }}
      style={[
        {
          backgroundColor: filled ? c.primary : "transparent",
          borderWidth: filled ? 0 : 1,
          borderColor: c.border,
          paddingVertical: 14,
          borderRadius: 14,
          alignItems: "center",
          overflow: "hidden",
          opacity: loading ? 0.7 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={filled ? c.onPrimary : c.text} />
      ) : (
        <Text style={{ color: filled ? c.onPrimary : kind === "danger" ? c.danger : c.text, fontWeight: "600", fontSize: 16 }}>{title}</Text>
      )}
    </Pressable>
  );
}

export function Input({ style, ...props }) {
  const { c } = useTheme();
  return (
    <TextInput
      placeholderTextColor={c.subtext}
      autoCapitalize="none"
      {...props}
      style={[{ backgroundColor: c.input, color: c.text, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 }, style]}
    />
  );
}

// Password box with an eye button to show or hide what you typed.
export function PasswordInput(props) {
  const { c } = useTheme();
  const [visible, setVisible] = useState(false);
  return (
    <View>
      <Input {...props} secureTextEntry={!visible} style={{ paddingRight: 48 }} />
      <Pressable onPress={() => setVisible(!visible)} hitSlop={10} style={{ position: "absolute", right: 14, top: 0, bottom: 0, justifyContent: "center" }}>
        <Ionicons name={visible ? "eye-off-outline" : "eye-outline"} size={22} color={c.subtext} />
      </Pressable>
    </View>
  );
}

export function Label({ children }) {
  const { c } = useTheme();
  return <Text style={{ color: c.subtext, fontSize: 13, marginTop: 14, marginBottom: 6 }}>{children}</Text>;
}

export function Chip({ title, selected, onPress }) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: selected ? "rgba(255,255,255,0.22)" : c.border }}
      style={{ paddingHorizontal: 14, paddingVertical: 7, borderRadius: 20, marginRight: 8, overflow: "hidden", backgroundColor: selected ? c.primary : c.input }}
    >
      <Text style={{ color: selected ? c.onPrimary : c.text, fontSize: 14 }}>{title}</Text>
    </Pressable>
  );
}

// Round profile picture. Shows the first letter if there is no picture. Green dot when online.
export function Avatar({ uri, name, size = 48, online }) {
  const { c } = useTheme();
  return (
    <View style={{ width: size, height: size }}>
      {uri ? (
        <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.input }} />
      ) : (
        <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.input, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: c.subtext, fontSize: size * 0.4, fontWeight: "600" }}>{(name || "?")[0].toUpperCase()}</Text>
        </View>
      )}
      {online && (
        <View
          style={{
            position: "absolute", right: 0, bottom: 0, width: size * 0.26, height: size * 0.26,
            borderRadius: size, backgroundColor: c.online, borderWidth: 2, borderColor: c.card,
          }}
        />
      )}
    </View>
  );
}

export function Empty({ icon, title, children }) {
  const { c } = useTheme();
  return (
    <View style={{ alignItems: "center", padding: 40 }}>
      <Text style={{ fontSize: 44 }}>{icon}</Text>
      <Text style={{ color: c.text, fontSize: 18, fontWeight: "600", marginTop: 10 }}>{title}</Text>
      <Text style={{ color: c.subtext, textAlign: "center", marginTop: 6, marginBottom: 16 }}>{children}</Text>
    </View>
  );
}
