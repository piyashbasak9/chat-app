// Notifications & Background Reliability settings + Android battery-restriction help screen.
import * as Notifications from "expo-notifications";
import { useEffect, useState } from "react";
import { Alert, Platform, ScrollView, Switch, Text, View } from "react-native";
import CgramNative from "../../modules/cgram-native";
import { Button } from "../components/ui";
import { ensureNotificationPermission, getNotificationPrefs, hasRemotePush, loadNotificationPrefs, registerForPush, saveNotificationPrefs } from "../notifications";
import { useTheme } from "../theme";

export default function NotificationSettingsScreen() {
  const { c } = useTheme();
  const [hidePreview, setHidePreview] = useState(() => getNotificationPrefs().hidePreview);
  const [permStatus, setPermStatus] = useState("unknown");
  const [batteryOk, setBatteryOk] = useState(true);
  const [pushOk, setPushOk] = useState(hasRemotePush());

  const refresh = async () => {
    const p = await loadNotificationPrefs();
    setHidePreview(!!p.hidePreview);
    try {
      const { status } = await Notifications.getPermissionsAsync();
      setPermStatus(status);
    } catch {}
    try {
      if (Platform.OS === "android" && CgramNative?.isIgnoringBatteryOptimizations) {
        setBatteryOk(!!CgramNative.isIgnoringBatteryOptimizations());
      }
    } catch {}
    setPushOk(hasRemotePush());
  };

  useEffect(() => {
    refresh();
  }, []);

  const toggleHidePreview = async (val) => {
    setHidePreview(val);
    await saveNotificationPrefs({ hidePreview: val });
  };

  const askPermission = async () => {
    const ok = await ensureNotificationPermission();
    await registerForPush();
    await refresh();
    if (!ok) Alert.alert("Permission blocked", "Enable Cgram notifications in your phone Settings → Apps → Cgram → Notifications.");
  };

  const openBattery = () => {
    const opened = CgramNative?.openBatterySettings?.();
    if (!opened) Alert.alert("Battery settings", "Open Settings → Apps → Cgram → Battery and choose Unrestricted.");
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <View style={{ backgroundColor: c.card, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: c.border }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <View style={{ flex: 1, marginRight: 12 }}>
            <Text style={{ color: c.text, fontSize: 16, fontWeight: "600" }}>Hide message preview</Text>
            <Text style={{ color: c.subtext, fontSize: 13, marginTop: 3 }}>Show "New message" instead of the message text in notifications.</Text>
          </View>
          <Switch value={hidePreview} onValueChange={toggleHidePreview} trackColor={{ true: c.primary }} />
        </View>
      </View>

      <View style={{ backgroundColor: c.card, borderRadius: 16, padding: 16, marginTop: 14, borderWidth: 1, borderColor: c.border }}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: "700" }}>Notification status</Text>
        <Text style={{ color: c.subtext, marginTop: 8 }}>
          OS Permission: <Text style={{ color: permStatus === "granted" ? c.online : c.danger, fontWeight: "700" }}>{permStatus}</Text>
        </Text>
        <Text style={{ color: c.subtext, marginTop: 4 }}>
          Background Push (FCM): <Text style={{ color: pushOk ? c.online : c.subtext, fontWeight: "700" }}>{pushOk ? "Connected" : "Local fallback active"}</Text>
        </Text>
        <Button title="Check & Enable Notifications" kind="secondary" onPress={askPermission} style={{ marginTop: 14 }} />
      </View>

      <View style={{ backgroundColor: c.card, borderRadius: 16, padding: 16, marginTop: 14, borderWidth: 1, borderColor: c.border }}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: "700" }}>Background & Battery Help</Text>
        <Text style={{ color: c.subtext, marginTop: 8, lineHeight: 20 }}>
          Battery optimization: <Text style={{ color: batteryOk ? c.online : c.danger, fontWeight: "700" }}>{batteryOk ? "Unrestricted ✓" : "Restricted (may delay notifications)"}</Text>
        </Text>
        <Text style={{ color: c.subtext, marginTop: 8, lineHeight: 20 }}>
          Some Android phones (Xiaomi/MIUI, Samsung, Oppo, Vivo, Realme) pause apps in the background. To receive calls and messages reliably even when your screen is locked:
        </Text>
        <Text style={{ color: c.text, marginTop: 8, lineHeight: 22 }}>
          1. Set Battery usage for Cgram to <Text style={{ fontWeight: "700" }}>Unrestricted</Text>.{"\n"}
          2. Enable <Text style={{ fontWeight: "700" }}>Auto-start / Background activity</Text> (Xiaomi, Oppo, Vivo).{"\n"}
          3. Allow notifications on the lock screen for <Text style={{ fontWeight: "700" }}>Messages, Groups, and Calls</Text> channels.
        </Text>
        {Platform.OS === "android" && <Button title="Open Battery Settings" onPress={openBattery} style={{ marginTop: 14 }} />}
      </View>
    </ScrollView>
  );
}
