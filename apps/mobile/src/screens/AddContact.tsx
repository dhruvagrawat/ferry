import { useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { contactCode, type Identity } from "@ferry/core";
import { addScannedContact } from "../lib/ferry";
import { Scanner } from "../ui/Scanner";
import { Button, C } from "../ui/theme";

/** My code to show, then the other person's to scan. Both sides scan, like exchanging cards. */
export function AddContact({ me, onDone, onAdded }: { me: Identity; onDone: () => void; onAdded: (peer: string) => void }) {
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const code = useMemo(() => contactCode(me), [me]);

  const onScan = async (text: string) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const res = await addScannedContact(text);
      if (res && "peer" in res) return onAdded(res.peer);
      setError(res ? res.error : "That isn't a Ferry contact code.");
    } catch {
      setError("Couldn't save this contact. Try again.");
    }
    busy.current = false;
  };

  if (scanning)
    return (
      <Scanner onScan={onScan} onCancel={() => setScanning(false)}>
        <Text style={{ color: error ? C.amber : C.paper, textAlign: "center" }} accessibilityLiveRegion="polite">
          {error ?? "Point at the code on the other person's phone"}
        </Text>
      </Scanner>
    );
  return (
    <ScrollView contentContainerStyle={s.page}>
      <Text style={s.title}>Add a contact</Text>
      <Text style={s.body}>Show this code to the other person, and scan theirs. You each get the other&apos;s real keys, so nobody can pretend to be them.</Text>
      <View style={s.qr} accessible accessibilityRole="image" accessibilityLabel="Your contact QR code">
        <QRCode value={code} size={250} ecl="L" backgroundColor="#ffffff" />
      </View>
      <Text style={s.name}>{me.nickname}</Text>
      <Button title="Scan their code" onPress={() => setScanning(true)} style={s.wide} />
      <Button title="Back" tone="ghost" onPress={onDone} style={s.wide} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 },
  title: { color: C.paper, fontSize: 22, fontWeight: "800" },
  body: { color: C.mute, lineHeight: 21, textAlign: "center" },
  qr: { padding: 14, backgroundColor: "#fff", borderRadius: 16, marginTop: 8 },
  name: { color: C.paper, fontSize: 16, fontWeight: "600", marginBottom: 8 },
  wide: { alignSelf: "stretch" },
});
