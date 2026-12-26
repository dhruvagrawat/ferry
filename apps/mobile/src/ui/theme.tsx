import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View, type PressableProps, type TextInputProps } from "react-native";
import { getState, subscribe, type FerryState } from "../lib/ferry";

export const C = {
  ink: "#0b0f0e",
  panel: "#121816",
  line: "#22302b",
  mute: "#7f918a",
  paper: "#e9efe9",
  signal: "#5cf2a8",
  amber: "#f2c45c",
  danger: "#f2705c",
};

export const mono = { fontFamily: "monospace" } as const;

export function useFerry(): FerryState {
  const [s, setS] = useState(getState());
  useEffect(() => subscribe(setS), []);
  return s;
}

export function Button({ title, tone = "signal", style, disabled, ...rest }: PressableProps & { title: string; tone?: "signal" | "ghost" | "danger" }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        s.btn,
        tone === "signal" && { backgroundColor: C.signal },
        tone === "ghost" && { borderColor: C.line, borderWidth: 1 },
        tone === "danger" && { borderColor: C.danger, borderWidth: 1 },
        pressed && { opacity: 0.8 },
        disabled && { opacity: 0.4 },
        typeof style === "function" ? undefined : style,
      ]}
      {...rest}
    >
      <Text style={[s.btnText, { color: tone === "signal" ? C.ink : tone === "danger" ? C.danger : C.paper }]}>{title}</Text>
    </Pressable>
  );
}

export function Field(props: TextInputProps) {
  return <TextInput placeholderTextColor={C.mute} {...props} style={[s.field, props.style]} />;
}

export function Label({ children }: { children: string }) {
  return <Text style={s.label}>{children.toUpperCase()}</Text>;
}

export function Verified() {
  return <Text style={{ color: C.signal, fontSize: 13, fontWeight: "700" }}>✓ Verified</Text>;
}

export function Empty({ title, body }: { title: string; body: string }) {
  return (
    <View style={{ padding: 28, alignItems: "center" }}>
      <Text style={{ color: C.paper, fontSize: 16, fontWeight: "600" }}>{title}</Text>
      <Text style={{ color: C.mute, textAlign: "center", marginTop: 8, lineHeight: 20 }}>{body}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  btn: { borderRadius: 10, minHeight: 44, justifyContent: "center", paddingVertical: 13, paddingHorizontal: 18, alignItems: "center" },
  btnText: { fontWeight: "700", fontSize: 15 },
  field: {
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.panel,
    color: C.paper,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
  },
  label: { ...mono, color: C.mute, fontSize: 11, letterSpacing: 1.5 },
});
