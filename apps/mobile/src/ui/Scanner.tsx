import { Linking, StyleSheet, Text, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import type { ReactNode } from "react";
import { Button, C } from "./theme";

/** Full-screen QR scanner with the permission prompt built in. `children` sits below the camera. */
export function Scanner({ onScan, onCancel, children }: { onScan: (text: string) => void; onCancel: () => void; children: ReactNode }) {
  const [permission, requestPermission] = useCameraPermissions();
  if (!permission) return <View style={{ flex: 1 }} />;
  if (!permission.granted) {
    const blocked = !permission.canAskAgain;
    return (
      <View style={s.center}>
        <Text style={s.body}>
          Ferry needs the camera to read QR codes. Nothing is recorded or sent anywhere.
          {blocked ? " Camera access is blocked, so you'll need to allow it in Settings." : ""}
        </Text>
        <Button title={blocked ? "Open Settings" : "Allow camera"} onPress={() => (blocked ? Linking.openSettings() : requestPermission())} style={{ marginTop: 20 }} />
        <Button title="Back" tone="ghost" onPress={onCancel} style={{ marginTop: 10 }} />
      </View>
    );
  }
  return (
    <View style={{ flex: 1 }}>
      <CameraView style={{ flex: 1 }} barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={({ data }) => onScan(data)} />
      <View style={s.panel}>
        {children}
        <Button title="Cancel" tone="ghost" onPress={onCancel} style={{ marginTop: 12 }} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, justifyContent: "center", padding: 24 },
  body: { color: C.mute, lineHeight: 21, textAlign: "center" },
  panel: { padding: 16, backgroundColor: C.ink, borderTopWidth: 1, borderColor: C.line },
});
