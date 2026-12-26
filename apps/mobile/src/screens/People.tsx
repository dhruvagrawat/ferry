import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { shortId, toHex } from "@ferry/core";
import { Button, C, Empty, Verified, mono, useFerry } from "../ui/theme";

/** Contacts and everyone this phone has heard, latest conversations first. */
export function People({ onOpen, onAdd }: { onOpen: (peer: string) => void; onAdd: () => void }) {
  const st = useFerry();
  const peers = [...st.peers].sort((a, b) => {
    const la = st.chats[toHex(a.peerId)]?.at(-1)?.timestamp ?? 0;
    const lb = st.chats[toHex(b.peerId)]?.at(-1)?.timestamp ?? 0;
    const verified = Number(st.contacts.has(toHex(b.peerId))) - Number(st.contacts.has(toHex(a.peerId)));
    return lb - la || verified || a.nickname.localeCompare(b.nickname);
  });
  return (
    <View style={{ flex: 1 }}>
      <View style={s.head}>
        <Text style={s.title} accessibilityRole="header">People</Text>
        <Button title="Add contact" tone="ghost" onPress={onAdd} />
      </View>
      <FlatList
        data={peers}
        keyExtractor={(p) => toHex(p.peerId)}
        ListEmptyComponent={<Empty title="Nobody yet" body="Phones running Ferry within Bluetooth range show up here, and so do people they've heard from. Meeting someone? Add them by QR code." />}
        renderItem={({ item }) => {
          const id = toHex(item.peerId);
          const last = st.chats[id]?.at(-1);
          const unread = st.unread[id] ?? 0;
          return (
            <Pressable onPress={() => onOpen(id)} accessibilityRole="button" style={({ pressed }) => [s.row, pressed && { backgroundColor: C.panel }]}>
              <View style={s.avatar}>
                <Text style={{ color: C.ink, fontWeight: "800" }}>{item.nickname.slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: C.paper, fontSize: 16, fontWeight: "600" }}>
                  {item.nickname} <Text style={s.id}>{shortId(item.peerId)}</Text>
                </Text>
                <Text numberOfLines={1} style={{ color: C.mute, marginTop: 2 }}>
                  {last ? `${last.mine ? "You: " : ""}${last.text}` : "No messages yet"}
                </Text>
              </View>
              {st.contacts.has(id) && <Verified />}
              {unread > 0 && (
                <View style={s.badge} accessible accessibilityLabel={`${unread} unread`}>
                  <Text style={{ color: C.ink, fontSize: 12, fontWeight: "800" }}>{unread}</Text>
                </View>
              )}
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderColor: C.line },
  title: { color: C.paper, fontSize: 22, fontWeight: "800" },
  id: { ...mono, color: C.mute, fontSize: 12, fontWeight: "400" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderColor: C.line },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.signal, alignItems: "center", justifyContent: "center" },
  badge: { minWidth: 22, height: 22, borderRadius: 11, backgroundColor: C.signal, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
});
