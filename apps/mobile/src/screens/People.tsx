import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { shortId, toHex } from "@ferry/core";
import { C, Empty, Label, mono, useFerry } from "../ui/theme";

/** Everyone this phone has heard announce, nearest conversations first. */
export function People({ onOpen }: { onOpen: (peer: string) => void }) {
  const st = useFerry();
  const peers = [...st.peers].sort((a, b) => {
    const la = st.chats[toHex(a.peerId)]?.at(-1)?.timestamp ?? 0;
    const lb = st.chats[toHex(b.peerId)]?.at(-1)?.timestamp ?? 0;
    return lb - la || a.nickname.localeCompare(b.nickname);
  });
  return (
    <View style={{ flex: 1 }}>
      <View style={s.head}>
        <Text style={s.title}>People</Text>
        <Label>{`${st.links} in range · ${st.peers.length} heard`}</Label>
      </View>
      <FlatList
        data={peers}
        keyExtractor={(p) => toHex(p.peerId)}
        ListEmptyComponent={<Empty title="Nobody yet" body="Phones running Ferry within Bluetooth range show up here, and so do people they've heard from." />}
        renderItem={({ item }) => {
          const id = toHex(item.peerId);
          const last = st.chats[id]?.at(-1);
          const unread = st.unread[id] ?? 0;
          return (
            <Pressable onPress={() => onOpen(id)} style={({ pressed }) => [s.row, pressed && { backgroundColor: C.panel }]}>
              <View style={s.avatar}>
                <Text style={{ color: C.ink, fontWeight: "800" }}>{item.nickname.slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: C.paper, fontSize: 16, fontWeight: "600" }}>{item.nickname}</Text>
                <Text numberOfLines={1} style={{ color: C.mute, marginTop: 2 }}>
                  {last ? last.text : <Text style={mono}>{shortId(item.peerId)}</Text>}
                </Text>
              </View>
              {unread > 0 && (
                <View style={s.badge}>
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
  head: { paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderColor: C.line, gap: 4 },
  title: { color: C.paper, fontSize: 22, fontWeight: "800" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderColor: C.line },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: C.signal, alignItems: "center", justifyContent: "center" },
  badge: { minWidth: 22, height: 22, borderRadius: 11, backgroundColor: C.signal, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
});
