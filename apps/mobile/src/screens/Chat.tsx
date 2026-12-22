import { useEffect, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { safetyNumber, toHex, type ChatMessage } from "@ferry/core";
import { markRead, peerName, sendDirect, sendPublic } from "../lib/ferry";
import { Button, C, Empty, Field, mono, useFerry } from "../ui/theme";

function Bubble({ m, delivered }: { m: ChatMessage; delivered: boolean }) {
  const time = new Date(m.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return (
    <View style={[s.bubble, m.mine ? s.mine : s.theirs]}>
      {!m.mine && m.kind === "public" && <Text style={s.from}>{m.from.nickname}</Text>}
      <Text style={{ color: m.mine ? C.ink : C.paper, fontSize: 15, lineHeight: 21 }}>{m.text}</Text>
      <Text style={[s.meta, { color: m.mine ? "#1d4d36" : C.mute }]}>
        {time}
        {m.mine && m.kind === "direct" ? (delivered ? " · delivered" : " · sent") : ""}
      </Text>
    </View>
  );
}

/** The public room when `peer` is undefined; otherwise an encrypted conversation. */
export function Chat({ peer, onBack }: { peer?: string; onBack?: () => void }) {
  const st = useFerry();
  const [text, setText] = useState("");
  const list = useRef<FlatList<ChatMessage>>(null);
  const messages = peer ? (st.chats[peer] ?? []) : st.room;
  const them = peer ? st.peers.find((p) => toHex(p.peerId) === peer) : undefined;
  const [showSafety, setShowSafety] = useState(false);

  useEffect(() => {
    if (peer) markRead(peer);
  }, [peer, messages.length]);

  const send = () => {
    if (peer) sendDirect(peer, text);
    else sendPublic(text);
    setText("");
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={s.head}>
        {onBack && (
          <Pressable onPress={onBack} hitSlop={12} accessibilityLabel="Back">
            <Text style={{ color: C.signal, fontSize: 15 }}>‹ Back</Text>
          </Pressable>
        )}
        <View style={{ flex: 1 }}>
          <Text style={s.title}>{peer ? peerName(peer) : "Nearby room"}</Text>
          <Text style={s.sub}>
            {peer ? "End-to-end encrypted · relayed by nearby phones" : "Public: everyone within a few hops can read this"}
          </Text>
        </View>
        {them && st.me && (
          <Pressable onPress={() => setShowSafety((v) => !v)} hitSlop={10}>
            <Text style={{ ...mono, color: C.mute, fontSize: 12 }}>verify</Text>
          </Pressable>
        )}
      </View>
      {showSafety && them && st.me && (
        <View style={s.safety}>
          <Text style={{ color: C.mute, fontSize: 13 }}>Compare this number with {them.nickname} in person. If it matches on both phones, nobody is impersonating either of you.</Text>
          <Text style={{ ...mono, color: C.signal, fontSize: 22, marginTop: 8, letterSpacing: 2 }}>{safetyNumber(st.me.signPublic, them.signPublic)}</Text>
        </View>
      )}
      <FlatList
        ref={list}
        data={messages}
        keyExtractor={(m) => m.id}
        renderItem={({ item }) => <Bubble m={item} delivered={st.delivered.has(item.id)} />}
        contentContainerStyle={{ padding: 14, gap: 8, flexGrow: 1 }}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        ListEmptyComponent={
          <Empty
            title={peer ? "No messages yet" : "Quiet around here"}
            body={peer ? "Messages hop through nearby phones and wait for them if they're out of range." : "Anyone running Ferry nearby will see what you post here."}
          />
        }
      />
      <View style={s.compose}>
        <Field value={text} onChangeText={setText} placeholder={peer ? "Private message" : "Message everyone nearby"} style={{ flex: 1 }} onSubmitEditing={send} returnKeyType="send" maxLength={600} />
        <Button title="Send" onPress={send} disabled={!text.trim()} />
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderColor: C.line },
  title: { color: C.paper, fontSize: 17, fontWeight: "700" },
  sub: { color: C.mute, fontSize: 12, marginTop: 2 },
  safety: { margin: 12, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel },
  bubble: { maxWidth: "82%", borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  mine: { alignSelf: "flex-end", backgroundColor: C.signal },
  theirs: { alignSelf: "flex-start", backgroundColor: C.panel, borderWidth: 1, borderColor: C.line },
  from: { color: C.signal, fontSize: 12, fontWeight: "700", marginBottom: 2 },
  meta: { fontSize: 11, marginTop: 4 },
  compose: { flexDirection: "row", gap: 8, padding: 10, borderTopWidth: 1, borderColor: C.line },
});
