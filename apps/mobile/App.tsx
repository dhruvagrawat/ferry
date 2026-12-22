import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { loadIdentity, saveIdentity, start } from "./src/lib/ferry";
import { Chat } from "./src/screens/Chat";
import { Files } from "./src/screens/Files";
import { Me } from "./src/screens/Me";
import { People } from "./src/screens/People";
import { Button, C, Field, mono, useFerry } from "./src/ui/theme";

type Tab = "room" | "people" | "files" | "me";
const TABS: { key: Tab; label: string }[] = [
  { key: "room", label: "Room" },
  { key: "people", label: "People" },
  { key: "files", label: "Files" },
  { key: "me", label: "Me" },
];

function Onboarding() {
  const [name, setName] = useState("");
  return (
    <View style={{ flex: 1, padding: 24, justifyContent: "center", gap: 16 }}>
      <Text style={{ ...mono, color: C.signal, letterSpacing: 4 }}>FERRY</Text>
      <Text style={{ color: C.paper, fontSize: 32, fontWeight: "800", lineHeight: 38 }}>Talk without the internet.</Text>
      <Text style={{ color: C.mute, fontSize: 16, lineHeight: 23 }}>
        Nearby phones carry your messages over Bluetooth, hop by hop, encrypted end to end. Pick a name people will see. You can change it later by resetting.
      </Text>
      <Field value={name} onChangeText={setName} placeholder="Your name" maxLength={32} autoFocus style={{ marginTop: 10 }} />
      <Button title="Create my keys" onPress={() => saveIdentity(name).then(() => start())} disabled={!name.trim()} />
    </View>
  );
}

export default function App() {
  const st = useFerry();
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<Tab>("room");
  const [openPeer, setOpenPeer] = useState<string | null>(null);

  useEffect(() => {
    loadIdentity()
      .then((me) => me && start())
      .finally(() => setReady(true));
  }, []);

  const unread = Object.values(st.unread).reduce((a, b) => a + b, 0);

  return (
    <SafeAreaProvider>
      <SafeAreaView style={s.root} edges={["top", "bottom"]}>
        <StatusBar style="light" />
        {!ready ? null : !st.me ? (
          <Onboarding />
        ) : (
          <>
            <View style={{ flex: 1 }}>
              {tab === "room" && <Chat />}
              {tab === "people" && (openPeer ? <Chat peer={openPeer} onBack={() => setOpenPeer(null)} /> : <People onOpen={setOpenPeer} />)}
              {tab === "files" && <Files />}
              {tab === "me" && <Me />}
            </View>
            <View style={s.tabs}>
              {TABS.map((t) => (
                <Pressable key={t.key} onPress={() => setTab(t.key)} style={s.tab} accessibilityRole="tab" accessibilityState={{ selected: tab === t.key }}>
                  <Text style={[s.tabText, tab === t.key && { color: C.signal }]}>
                    {t.label}
                    {t.key === "people" && unread > 0 ? ` · ${unread}` : ""}
                  </Text>
                  {t.key === "me" && <View style={[s.dot, { backgroundColor: st.status === "running" ? C.signal : C.mute }]} />}
                </Pressable>
              ))}
            </View>
          </>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.ink },
  tabs: { flexDirection: "row", borderTopWidth: 1, borderColor: C.line, backgroundColor: C.ink },
  tab: { flex: 1, alignItems: "center", paddingVertical: 14, flexDirection: "row", justifyContent: "center", gap: 6 },
  tabText: { ...mono, color: C.mute, fontSize: 12, letterSpacing: 1 },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
