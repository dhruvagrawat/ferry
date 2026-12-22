import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import QRCode from "react-native-qrcode-svg";
import { FountainDecoder, FountainEncoder, type DecodeProgress } from "@ferry/core";
import { Button, C, Label, mono } from "../ui/theme";

const MAX_BYTES = 256 * 1024; // QR streams suit small files: ~650 frames at most
const FRAME_MS = 140;

type Mode = "menu" | "send" | "receive";

function Sender({ onDone }: { onDone: () => void }) {
  const [frame, setFrame] = useState<string | null>(null);
  const [info, setInfo] = useState<{ name: string; size: number; k: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const enc = useRef<FountainEncoder | null>(null);

  useEffect(() => {
    (async () => {
      const res = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
      if (res.canceled) return onDone();
      const asset = res.assets[0]!;
      const data = await new File(asset.uri).bytes();
      if (data.length > MAX_BYTES) {
        setError(`That file is ${(data.length / 1024).toFixed(0)} KB. QR transfer works best under ${MAX_BYTES / 1024} KB.`);
        return;
      }
      enc.current = new FountainEncoder({ name: asset.name, data: new Uint8Array(data) }, 300);
      setInfo({ name: asset.name, size: data.length, k: enc.current.k });
    })().catch((e) => setError(String(e)));
  }, [onDone]);

  useEffect(() => {
    if (!info) return;
    const t = setInterval(() => setFrame(enc.current!.nextFrame()), FRAME_MS);
    return () => clearInterval(t);
  }, [info]);

  if (error)
    return (
      <View style={s.center}>
        <Text style={s.body}>{error}</Text>
        <Button title="Back" tone="ghost" onPress={onDone} style={{ marginTop: 20 }} />
      </View>
    );
  return (
    <View style={s.center}>
      <View style={s.qr}>{frame ? <QRCode value={frame} size={300} ecl="L" backgroundColor="#ffffff" /> : <View style={{ width: 300, height: 300 }} />}</View>
      {info && (
        <>
          <Text style={[s.title, { marginTop: 22 }]}>{info.name}</Text>
          <Text style={s.body}>
            {(info.size / 1024).toFixed(1)} KB · about {info.k} frames. Keep this screen bright and let the other phone point its camera at it. Missed frames don&apos;t matter.
          </Text>
        </>
      )}
      <Button title="Stop" tone="ghost" onPress={onDone} style={{ marginTop: 20, alignSelf: "stretch" }} />
    </View>
  );
}

function Receiver({ onDone }: { onDone: () => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const dec = useRef(new FountainDecoder());
  const [p, setP] = useState<DecodeProgress>({ received: 0, solved: 0, total: 0, done: false });
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (!p.done || !p.file || saved) return;
    const safe = p.file.name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "received";
    const out = new File(Paths.cache, `ferry-${Date.now()}-${safe}`);
    out.write(p.file.data).then(() => setSaved(out.uri));
  }, [p, saved]);

  if (!permission) return <View style={s.center} />;
  if (!permission.granted)
    return (
      <View style={s.center}>
        <Text style={s.body}>Ferry needs the camera to read QR codes. Nothing is recorded or sent anywhere.</Text>
        <Button title="Allow camera" onPress={requestPermission} style={{ marginTop: 20, alignSelf: "stretch" }} />
        <Button title="Back" tone="ghost" onPress={onDone} style={{ marginTop: 10, alignSelf: "stretch" }} />
      </View>
    );

  if (p.done)
    return (
      <View style={s.center}>
        <Text style={[s.title, { color: p.file ? C.signal : C.danger }]}>{p.file ? "Received and verified" : "Transfer failed"}</Text>
        <Text style={s.body}>{p.file ? `${p.file.name} · ${(p.file.data.length / 1024).toFixed(1)} KB · checksum matched after ${p.received} frames` : p.error}</Text>
        {saved && <Button title="Open or share" onPress={() => Sharing.shareAsync(saved)} style={{ marginTop: 20, alignSelf: "stretch" }} />}
        <Button title="Done" tone="ghost" onPress={onDone} style={{ marginTop: 10, alignSelf: "stretch" }} />
      </View>
    );

  const pct = p.total ? Math.round((p.solved / p.total) * 100) : 0;
  return (
    <View style={{ flex: 1 }}>
      <CameraView
        style={{ flex: 1 }}
        barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
        onBarcodeScanned={({ data }) => setP(dec.current.push(data))}
      />
      <View style={s.progressBox}>
        <Label>{p.total ? `${pct}% · ${p.received} frames` : "Point at the sender's screen"}</Label>
        <View style={s.bar}>
          <View style={[s.fill, { width: `${pct}%` }]} />
        </View>
        <Button title="Cancel" tone="ghost" onPress={onDone} style={{ marginTop: 12 }} />
      </View>
    </View>
  );
}

export function Files() {
  const [mode, setMode] = useState<Mode>("menu");
  if (mode === "send") return <Sender onDone={() => setMode("menu")} />;
  if (mode === "receive") return <Receiver onDone={() => setMode("menu")} />;
  return (
    <View style={{ flex: 1, padding: 20, gap: 14 }}>
      <Text style={[s.title, { fontSize: 22 }]}>Air-gapped files</Text>
      <Text style={s.body}>
        Move a file between two phones with no network at all: one shows a stream of QR codes, the other reads them with its camera. Works in airplane mode.
      </Text>
      <Button title="Send a file" onPress={() => setMode("send")} style={{ marginTop: 10 }} />
      <Button title="Receive a file" tone="ghost" onPress={() => setMode("receive")} />
      <Text style={[s.body, { ...mono, fontSize: 12, marginTop: 10 }]}>Fountain-coded · SHA-256 verified · up to {MAX_BYTES / 1024} KB</Text>
    </View>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  qr: { padding: 14, backgroundColor: "#fff", borderRadius: 16 },
  title: { color: C.paper, fontSize: 18, fontWeight: "700", textAlign: "center" },
  body: { color: C.mute, lineHeight: 21, textAlign: "center", marginTop: 8 },
  progressBox: { padding: 16, backgroundColor: C.ink, borderTopWidth: 1, borderColor: C.line },
  bar: { height: 6, borderRadius: 3, backgroundColor: C.line, marginTop: 10, overflow: "hidden" },
  fill: { height: 6, backgroundColor: C.signal },
});
