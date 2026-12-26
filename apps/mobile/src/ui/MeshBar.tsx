import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { start, type FerryState } from "../lib/ferry";
import { C, mono, useFerry } from "./theme";

type Line = { text: string; color: string; action?: { label: string; run: () => void } };

function describe(st: FerryState): Line {
  const turnOn = { label: "Turn on", run: () => void start() };
  switch (st.status) {
    case "running":
      return st.links > 0
        ? { text: `${st.links} phone${st.links === 1 ? "" : "s"} in range`, color: C.signal }
        : { text: "Looking for phones nearby", color: C.amber };
    case "starting":
      return { text: "Starting…", color: C.amber };
    case "bluetooth-off":
      return { text: "Bluetooth is off", color: C.danger, action: { label: "Settings", run: () => void Linking.sendIntent("android.settings.BLUETOOTH_SETTINGS").catch(() => Linking.openSettings()) } };
    case "denied":
      return { text: "Bluetooth permission needed", color: C.danger, action: { label: "Settings", run: () => void Linking.openSettings() } };
    case "unsupported":
      return { text: "No Bluetooth mesh on this phone", color: C.mute };
    case "error":
      return { text: st.error ?? "Bluetooth error", color: C.danger };
    default:
      return { text: "Mesh is off", color: C.mute, action: turnOn };
  }
}

/** One line at the top of every screen saying whether messages can travel right now. */
export function MeshBar() {
  const line = describe(useFerry());
  return (
    <View style={s.bar}>
      <View style={[s.dot, { backgroundColor: line.color }]} />
      <Text style={s.text} accessibilityLiveRegion="polite" numberOfLines={1}>
        {line.text}
      </Text>
      {line.action && (
        <Pressable onPress={line.action.run} hitSlop={14} accessibilityRole="button">
          <Text style={s.action}>{line.action.label}</Text>
        </Pressable>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 16, minHeight: 36, backgroundColor: C.panel, borderBottomWidth: 1, borderColor: C.line },
  dot: { width: 7, height: 7, borderRadius: 4 },
  text: { ...mono, flex: 1, color: C.paper, fontSize: 12 },
  action: { color: C.signal, fontSize: 13, fontWeight: "700" },
});
