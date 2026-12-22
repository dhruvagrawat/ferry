import { Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { shortId } from "@ferry/core";
import { resetIdentity, start, stop } from "../lib/ferry";
import { Button, C, Label, mono, useFerry } from "../ui/theme";

const STATUS: Record<string, string> = {
  idle: "Mesh is off",
  starting: "Starting…",
  running: "Mesh is on",
  unsupported: "This phone can't run the Bluetooth mesh (it needs BLE advertising). QR files still work.",
  "bluetooth-off": "Bluetooth is off. Turn it on to join the mesh.",
  denied: "Ferry needs the Nearby devices permission to find other phones.",
  error: "Bluetooth error",
};

export function Me() {
  const st = useFerry();
  if (!st.me) return null;
  const on = st.status === "running" || st.status === "starting";
  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 18 }}>
      <Text style={s.title}>{st.me.nickname}</Text>
      <View style={s.card}>
        <Label>Your id</Label>
        <Text style={[s.value, mono]}>{shortId(st.me.peerId)}</Text>
        <Text style={s.body}>Made on this phone. There is no account, phone number or email behind it.</Text>
      </View>
      <View style={s.card}>
        <Label>Mesh</Label>
        <Text style={[s.value, { color: st.status === "running" ? C.signal : C.paper }]}>{STATUS[st.status]}</Text>
        {st.error && <Text style={[s.body, { color: C.danger }]}>{st.error}</Text>}
        <Text style={s.body}>
          {st.links} phone{st.links === 1 ? "" : "s"} in direct range · {st.peers.length} heard through the mesh
        </Text>
        <Button title={on ? "Turn mesh off" : "Turn mesh on"} tone={on ? "ghost" : "signal"} onPress={() => (on ? stop() : start())} style={{ marginTop: 12 }} />
      </View>
      <View style={s.card}>
        <Label>Privacy</Label>
        <Text style={s.body}>
          Private messages are end-to-end encrypted and signed. Relays can see that a message passed through, and short ids, but not the content. History lives only in memory and is gone when you close the app.
        </Text>
      </View>
      <Button
        title="Reset identity"
        tone="danger"
        onPress={() =>
          Alert.alert("Reset identity?", "This deletes your keys. People who knew you will see a new id.", [
            { text: "Cancel", style: "cancel" },
            { text: "Reset", style: "destructive", onPress: () => resetIdentity() },
          ])
        }
      />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  title: { color: C.paper, fontSize: 26, fontWeight: "800" },
  card: { borderWidth: 1, borderColor: C.line, backgroundColor: C.panel, borderRadius: 14, padding: 16, gap: 6 },
  value: { color: C.paper, fontSize: 18, fontWeight: "600" },
  body: { color: C.mute, lineHeight: 20 },
});
