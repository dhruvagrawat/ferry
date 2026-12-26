import { useCallback, useEffect, useState } from "react";
import { BackHandler, KeyboardAvoidingView, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { loadIdentity, saveIdentity, start } from "./src/lib/ferry";
import { AddContact } from "./src/screens/AddContact";
import { Chat } from "./src/screens/Chat";
import { Files } from "./src/screens/Files";
import { Me } from "./src/screens/Me";
import { People } from "./src/screens/People";
import { MeshBar } from "./src/ui/MeshBar";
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
  const [error, setError] = useState(false);
  const create = () =>
    saveIdentity(name)
      .then(() => start())
      .catch(() => setError(true));
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, padding: 24, justifyContent: "center", gap: 16 }}>
      <Text style={{ ...mono, color: C.signal, letterSpacing: 4 }}>FERRY</Text>
      <Text style={{ color: C.paper, fontSize: 32, fontWeight: "800", lineHeight: 38 }}>Talk without the internet.</Text>
      <Text style={{ color: C.mute, fontSize: 16, lineHeight: 23 }}>
        Nearby phones carry your messages over Bluetooth, hop by hop, encrypted end to end. Pick a name people will see. You can change it later by resetting.
      </Text>
      <Field value={name} onChangeText={setName} placeholder="Your name" maxLength={32} autoFocus style={{ marginTop: 10 }} />
      <Button title="Create my keys" onPress={create} disabled={!name.trim()} />
      {error && <Text style={{ color: C.danger }}>Your keys couldn&apos;t be saved on this phone. Please try again.</Text>}
    </KeyboardAvoidingView>
  );
}

export default function App() {
  const st = useFerry();
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [tab, setTab] = useState<Tab>("room");
  const [openPeer, setOpenPeer] = useState<string | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    loadIdentity()
      .then((me) => {
        if (me) start().catch(() => {});
      })
      // Never fall through to onboarding here: it would replace keys that still exist.
      .catch(() => setFailed(true))
      .finally(() => setReady(true));
  }, []);
  useEffect(load, [load]);

  // Android's back button steps out of a screen before it leaves the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (adding) setAdding(false);
      else if (tab === "people" && openPeer) setOpenPeer(null);
      else if (tab !== "room") setTab("room");
      else return false;
      return true;
    });
    return () => sub.remove();
  }, [adding, openPeer, tab]);

  const unread = Object.values(st.unread).reduce((a, b) => a + b, 0);

  return (
    <SafeAreaProvider>
      <SafeAreaView style={s.root} edges={["top", "bottom"]}>
        <StatusBar style="light" />
        {!ready ? null : failed ? (
          <View style={{ flex: 1, padding: 24, justifyContent: "center", gap: 16 }}>
            <Text style={{ color: C.paper, fontSize: 18, fontWeight: "700" }}>Your keys couldn&apos;t be read</Text>
            <Text style={{ color: C.mute, lineHeight: 21 }}>They are still on this phone. Unlock it and try again.</Text>
            <Button title="Try again" onPress={load} />
          </View>
        ) : !st.me ? (
          <Onboarding />
        ) : (
          <>
            <MeshBar />
            <View style={{ flex: 1 }}>
              {tab === "room" && <Chat />}
              {tab === "people" &&
                (adding ? (
                  <AddContact
                    me={st.me}
                    onDone={() => setAdding(false)}
                    onAdded={(peer) => {
                      setAdding(false);
                      setOpenPeer(peer);
                    }}
                  />
                ) : openPeer ? (
                  <Chat key={openPeer} peer={openPeer} onBack={() => setOpenPeer(null)} onScan={() => setAdding(true)} />
                ) : (
                  <People onOpen={setOpenPeer} onAdd={() => setAdding(true)} />
                ))}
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
});
