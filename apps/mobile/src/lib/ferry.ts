import { PermissionsAndroid, Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import {
  MeshNode,
  createIdentity,
  fromBase64,
  fromHex,
  toBase64,
  toHex,
  type ChatMessage,
  type Identity,
  type MeshEvent,
  type PublicIdentity,
} from "@ferry/core";
import FerryBle from "../../modules/ferry-ble";

/**
 * App-wide Ferry state: one MeshNode bound to the BLE transport, plus the message
 * history the screens render. Kept in memory only: nothing is written to disk except
 * the identity keys (in the OS keystore via SecureStore).
 */

const KEY = "ferry.identity.v1";

export type Status = "idle" | "starting" | "running" | "unsupported" | "bluetooth-off" | "denied" | "error";

export interface FerryState {
  me: Identity | null;
  status: Status;
  error: string | null;
  links: number;
  peers: PublicIdentity[];
  room: ChatMessage[];
  /** Direct conversations keyed by peer id (hex). */
  chats: Record<string, ChatMessage[]>;
  delivered: Set<string>;
  unread: Record<string, number>;
}

type Listener = (s: FerryState) => void;

let node: MeshNode | null = null;
let state: FerryState = {
  me: null,
  status: "idle",
  error: null,
  links: 0,
  peers: [],
  room: [],
  chats: {},
  delivered: new Set(),
  unread: {},
};
const listeners = new Set<Listener>();
const linkMtu = new Map<string, number>();
let announceTimer: ReturnType<typeof setInterval> | null = null;

function set(patch: Partial<FerryState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l(state));
}

export function subscribe(l: Listener): () => void {
  listeners.add(l);
  l(state);
  return () => listeners.delete(l);
}

export const getState = () => state;

/* ── Identity ─────────────────────────────────────────────────────────────── */

export async function loadIdentity(): Promise<Identity | null> {
  const raw = await SecureStore.getItemAsync(KEY);
  if (!raw) return null;
  const { nickname, sign, dh } = JSON.parse(raw) as { nickname: string; sign: string; dh: string };
  const me = createIdentity(nickname, { sign: fromHex(sign), dh: fromHex(dh) });
  set({ me });
  return me;
}

export async function saveIdentity(nickname: string): Promise<Identity> {
  const me = createIdentity(nickname.trim() || "Anonymous");
  await SecureStore.setItemAsync(KEY, JSON.stringify({ nickname: me.nickname, sign: toHex(me.signSecret), dh: toHex(me.dhSecret) }));
  set({ me });
  return me;
}

/** Wipes keys and history. Everyone who knew this identity will see a new one. */
export async function resetIdentity() {
  stop();
  await SecureStore.deleteItemAsync(KEY);
  node = null;
  set({ me: null, peers: [], room: [], chats: {}, delivered: new Set(), unread: {} });
}

/* ── Mesh ─────────────────────────────────────────────────────────────────── */

async function askPermissions(): Promise<boolean> {
  if (Platform.OS !== "android") return true;
  const P = PermissionsAndroid.PERMISSIONS;
  const wanted =
    Number(Platform.Version) >= 31
      ? [P.BLUETOOTH_SCAN, P.BLUETOOTH_ADVERTISE, P.BLUETOOTH_CONNECT]
      : [P.ACCESS_FINE_LOCATION];
  const res = await PermissionsAndroid.requestMultiple(wanted.filter(Boolean) as never);
  return Object.values(res).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
}

function onMeshEvent(e: MeshEvent) {
  if (e.type === "links") set({ links: e.count });
  if (e.type === "peer") set({ peers: node ? node.knownPeers() : [] });
  if (e.type === "delivered") set({ delivered: new Set(state.delivered).add(e.id) });
  if (e.type === "message") addMessage(e.message);
}

function addMessage(m: ChatMessage) {
  if (m.kind === "public") {
    set({ room: [...state.room, m].slice(-500) });
    return;
  }
  const peer = m.peer!;
  set({
    chats: { ...state.chats, [peer]: [...(state.chats[peer] ?? []), m].slice(-500) },
    unread: m.mine ? state.unread : { ...state.unread, [peer]: (state.unread[peer] ?? 0) + 1 },
  });
}

export async function start() {
  if (!state.me) return;
  if (!FerryBle.isSupported()) return set({ status: "unsupported" });
  if (!FerryBle.isEnabled()) return set({ status: "bluetooth-off" });
  set({ status: "starting", error: null });
  if (!(await askPermissions())) return set({ status: "denied" });

  if (!node) node = new MeshNode(state.me, { onEvent: onMeshEvent });
  const n = node;

  FerryBle.addListener("onLink", ({ id, mtu }) => {
    linkMtu.set(id, mtu);
    n.addLink({ id, mtu: Math.max(23, mtu - 3), send: (frame) => FerryBle.send(id, toBase64(frame)) });
  });
  FerryBle.addListener("onLinkLost", ({ id }) => {
    linkMtu.delete(id);
    n.removeLink(id);
  });
  FerryBle.addListener("onData", ({ id, data }) => n.receive(id, fromBase64(data)));
  FerryBle.addListener("onState", ({ state: s, error }) => {
    if (s === "running") set({ status: "running" });
    else if (s === "off") set({ status: "bluetooth-off" });
    else if (s === "error") set({ status: "error", error });
  });

  const tag = Array.from({ length: 4 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, "0")).join("");
  FerryBle.start(tag);
  announceTimer = setInterval(() => n.announce(), 45_000);
}

export function stop() {
  FerryBle.removeAllListeners("onLink");
  FerryBle.removeAllListeners("onLinkLost");
  FerryBle.removeAllListeners("onData");
  FerryBle.removeAllListeners("onState");
  FerryBle.stop();
  if (announceTimer) clearInterval(announceTimer);
  announceTimer = null;
  set({ status: "idle", links: 0 });
}

export function sendPublic(text: string) {
  if (!node || !text.trim()) return;
  addMessage(node.sendPublic(text.trim()));
}

export function sendDirect(peer: string, text: string) {
  if (!node || !text.trim()) return;
  addMessage(node.sendDirect(peer, text.trim()));
}

export function markRead(peer: string) {
  if (state.unread[peer]) set({ unread: { ...state.unread, [peer]: 0 } });
}

export function peerName(peer: string): string {
  return state.peers.find((p) => toHex(p.peerId) === peer)?.nickname ?? peer.slice(0, 8);
}
