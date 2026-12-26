import { useEffect, useRef, useState } from "react";
import { Alert, FlatList, KeyboardAvoidingView, Pressable, StyleSheet, Text, View } from "react-native";
import { safetyNumber, shortId, toHex, type ChatMessage } from "@ferry/core";
import { markRead, peerName, removeContact, sendDirect, sendPublic } from "../lib/ferry";
import { Button, C, Empty, Field, Verified, mono, useFerry } from "../ui/theme";

type Progress = "waiting for a phone in range" | "sent" | "delivered";

function Bubble({ m, progress, verified }: { m: ChatMessage; progress?: Progress; verified: boolean }) {
  const time = new Date(m.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return (
    <View style={[s.bubble, m.mine ? s.mine : s.theirs]}>
      {!m.mine && m.kind === "public" && (
        <Text style={s.from}>
          {m.from.nickname}
          {verified ? " ✓" : ""} <Text style={s.id}>{shortId(m.from.peerId)}</Text>
        </Text>
      )}
      <Text style={{ color: m.mine ? C.ink : C.paper, fontSize: 15, lineHeight: 21 }}>{m.text}</Text>
      <Text style={[s.meta, { color: m.mine ? "#1d4d36" : C.mute }]}>
        {time}
        {progress ? ` · ${progress}` : ""}
      </Text>
    </View>
  );
}

/** The public room when `peer` is undefined; otherwise an encrypted conversation. */
export function Chat({ peer, onBack, onScan }: { peer?: string; onBack?: () => void; onScan?: () => void }) {
  const st = useFerry();
  const [text, setText] = useState("");
  const list = useRef<FlatList<ChatMessage>>(null);
  const messages = peer ? (st.chats[peer] ?? []) : st.room;
  const them = peer ? st.peers.find((p) => toHex(p.peerId) === peer) : undefined;
  const verified = !!peer && st.contacts.has(peer);
  const [showSafety, setShowSafety] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** Follow new messages only while the reader is already at the bottom. */
  const atEnd = useRef(true);

  useEffect(() => {
    if (peer) markRead(peer);
  }, [peer, messages.length]);

  const send = () => {
    if (!text.trim()) return;
    if (!(peer ? sendDirect(peer, text) : sendPublic(text))) {
      setNotice("Nobody is in range, so this wasn't posted. Your text is still here.");
      return;
    }
    atEnd.current = true;
    setNotice(null);
    setText("");
  };

  const progress = (m: ChatMessage): Progress | undefined =>
    !m.mine || m.kind !== "direct" ? undefined : st.delivered.has(m.id) ? "delivered" : st.relayed.has(m.id) ? "sent" : "waiting for a phone in range";

  const confirmRemove = () =>
    Alert.alert("Remove contact?", "They lose the verified mark and are forgotten when Ferry closes. You can scan their code again.", [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => void removeContact(peer!) },
    ]);

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <View style={s.head}>
        {onBack && (
          <Pressable onPress={onBack} hitSlop={14} accessibilityRole="button" accessibilityLabel="Back">
            <Text style={{ color: C.signal, fontSize: 15 }}>‹ Back</Text>
          </Pressable>
        )}
        <View style={{ flex: 1 }}>
          <Text style={s.title} accessibilityRole="header">
            {peer ? peerName(peer) : "Nearby room"}
            {peer && <Text style={s.id}> {peer.slice(0, 8)}</Text>}
          </Text>
          <Text style={s.sub}>
            {peer ? "End-to-end encrypted · relayed by nearby phones" : "Public: everyone within a few hops can read this"}
          </Text>
        </View>
        {them && st.me && (
          <Pressable onPress={() => setShowSafety((v) => !v)} hitSlop={14} accessibilityRole="button" accessibilityState={{ expanded: showSafety }}>
            {verified ? <Verified /> : <Text style={{ color: C.amber, fontSize: 13, fontWeight: "700" }}>Verify</Text>}
          </Pressable>
        )}
      </View>
      {showSafety && them && st.me && (
        <View style={s.safety}>
          {verified && <Text style={{ color: C.paper, fontSize: 14, marginBottom: 8 }}>You scanned {them.nickname}&apos;s code in person, so this is really them.</Text>}
          <Text style={{ color: C.mute, fontSize: 13 }}>Compare this number with {them.nickname} in person. If it matches on both phones, nobody is impersonating either of you.</Text>
          <Text style={{ ...mono, color: C.signal, fontSize: 22, marginTop: 8, letterSpacing: 2 }}>{safetyNumber(st.me.signPublic, them.signPublic)}</Text>
          {verified ? (
            <Button title="Remove contact" tone="danger" onPress={confirmRemove} style={{ marginTop: 12 }} />
          ) : (
            <Button title="Scan their code instead" tone="ghost" onPress={onScan} style={{ marginTop: 12 }} />
          )}
        </View>
      )}
      <FlatList
        ref={list}
        data={messages}
        keyExtractor={(m) => m.id}
        renderItem={({ item }) => <Bubble m={item} progress={progress(item)} verified={st.contacts.has(toHex(item.from.peerId))} />}
        contentContainerStyle={{ padding: 14, gap: 8, flexGrow: 1 }}
        onScroll={({ nativeEvent: e }) => {
          atEnd.current = e.contentOffset.y + e.layoutMeasurement.height >= e.contentSize.height - 80;
        }}
        scrollEventThrottle={100}
        onContentSizeChange={() => atEnd.current && list.current?.scrollToEnd({ animated: true })}
        ListEmptyComponent={
          <Empty
            title={peer ? "No messages yet" : "Quiet around here"}
            body={peer ? "Messages hop through nearby phones and wait for them if they're out of range." : "Anyone running Ferry nearby will see what you post here."}
          />
        }
      />
      {notice && (
        <Text style={s.notice} accessibilityLiveRegion="polite">
          {notice}
        </Text>
      )}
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
  id: { ...mono, color: C.mute, fontSize: 11, fontWeight: "400" },
  notice: { color: C.amber, fontSize: 13, paddingHorizontal: 14, paddingBottom: 8 },
  meta: { fontSize: 11, marginTop: 4 },
  compose: { flexDirection: "row", gap: 8, padding: 10, borderTopWidth: 1, borderColor: C.line },
});
