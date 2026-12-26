import { PermissionsAndroid, Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import {
  MeshNode,
  createIdentity,
  parseContactCode,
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
 * history the screens render. Messages are kept in memory only. The identity keys and
 * the contacts you scan are saved, encrypted by the OS keystore, via SecureStore.
 */

const KEY = "ferry.identity.v1";
const CONTACTS = "ferry.contacts.v1";
const contactKey = (peer: string) => `ferry.contact.${peer}`;

export type Status = "idle" | "starting" | "running" | "unsupported" | "bluetooth-off" | "denied" | "error";

export interface FerryState {
  me: Identity | null;
  /** The user wants the mesh on. `status` says whether it actually is. */
  on: boolean;
  status: Status;
  error: string | null;
  links: number;
  peers: PublicIdentity[];
  room: ChatMessage[];
  /** Direct conversations keyed by peer id (hex). */
  chats: Record<string, ChatMessage[]>;
  /** Peer ids (hex) whose QR code was scanned in person. */
  contacts: Set<string>;
  /** Our direct messages that at least one other phone has picked up. */
  relayed: Set<string>;
  delivered: Set<string>;
  unread: Record<string, number>;
}

type Listener = (s: FerryState) => void;

let node: MeshNode | null = null;
let state: FerryState = {
  me: null,
  on: false,
  status: "idle",
  error: null,
  links: 0,
  peers: [],
  room: [],
  chats: {},
  contacts: new Set(),
  relayed: new Set(),
  delivered: new Set(),
  unread: {},
};
const listeners = new Set<Listener>();
const linkIds = new Set<string>();
/** Bumped by every start and stop, so a start that was still waiting knows it is stale. */
let session = 0;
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
  await open(me);
  return me;
}

export async function saveIdentity(nickname: string): Promise<Identity> {
  const me = createIdentity(nickname.trim() || "Anonymous");
  await SecureStore.setItemAsync(KEY, JSON.stringify({ nickname: me.nickname, sign: toHex(me.signSecret), dh: toHex(me.dhSecret) }));
  await open(me);
  return me;
}

/** Creates the node straight away, so messages can be written before the mesh is on. */
async function open(me: Identity) {
  node = new MeshNode(me, { onEvent: onMeshEvent });
  const contacts = await loadContacts();
  for (const c of contacts) node.addContact(c);
  set({ me, contacts: new Set(contacts.map((c) => toHex(c.peerId))), peers: node.knownPeers() });
}

/** Wipes keys and history. Everyone who knew this identity will see a new one. */
export async function resetIdentity() {
  stop();
  for (const peer of state.contacts) await SecureStore.deleteItemAsync(contactKey(peer));
  await SecureStore.deleteItemAsync(CONTACTS);
  await SecureStore.deleteItemAsync(KEY);
  node = null;
  set({ me: null, peers: [], room: [], chats: {}, contacts: new Set(), relayed: new Set(), delivered: new Set(), unread: {} });
}

/* ── Contacts ─────────────────────────────────────────────────────────────── */

async function loadContacts(): Promise<PublicIdentity[]> {
  const found: PublicIdentity[] = [];
  try {
    const ids = JSON.parse((await SecureStore.getItemAsync(CONTACTS)) ?? "[]") as string[];
    for (const id of ids) {
      const raw = await SecureStore.getItemAsync(contactKey(id));
      if (!raw) continue;
      const c = JSON.parse(raw) as { nickname: string; sign: string; dh: string };
      found.push({ nickname: c.nickname, signPublic: fromHex(c.sign), dhPublic: fromHex(c.dh), peerId: fromHex(id) });
    }
  } catch {
    // Unreadable contacts must not lock someone out of their own identity.
  }
  return found;
}

const saveContactIds = (ids: Set<string>) => SecureStore.setItemAsync(CONTACTS, JSON.stringify([...ids]));

export type ScanResult = { peer: string } | { error: string } | null;

/** Handles one scanned QR code. Null means it isn't a Ferry contact, so keep looking. */
export async function addScannedContact(code: string): Promise<ScanResult> {
  const who = parseContactCode(code);
  if (!who || !node || !state.me) return null;
  const peer = toHex(who.peerId);
  if (peer === toHex(state.me.peerId)) return { error: "That's your own code. Scan the one on the other phone." };
  await SecureStore.setItemAsync(contactKey(peer), JSON.stringify({ nickname: who.nickname, sign: toHex(who.signPublic), dh: toHex(who.dhPublic) }));
  const contacts = new Set(state.contacts).add(peer);
  await saveContactIds(contacts);
  node.addContact(who);
  set({ contacts, peers: node.knownPeers() });
  return { peer };
}

export async function removeContact(peer: string) {
  const contacts = new Set(state.contacts);
  contacts.delete(peer);
  await saveContactIds(contacts);
  await SecureStore.deleteItemAsync(contactKey(peer));
  node?.removeContact(peer);
  set({ contacts });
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
  if (e.type === "relayed") set({ relayed: new Set(state.relayed).add(e.id) });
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
  if (!node || state.on) return;
  if (!FerryBle.isSupported()) return set({ status: "unsupported" });
  const mine = ++session;
  set({ on: true, status: "starting", error: null });
  const allowed = await askPermissions();
  if (mine !== session) return; // stopped or restarted while the permission dialog was open
  if (!allowed) return set({ on: false, status: "denied" });

  const n = node;
  FerryBle.addListener("onLink", ({ id, mtu }) => {
    linkIds.add(id);
    n.addLink({ id, mtu: mtu - 3, send: (frame) => FerryBle.send(id, toBase64(frame)) });
  });
  FerryBle.addListener("onLinkLost", ({ id }) => {
    linkIds.delete(id);
    n.removeLink(id);
  });
  FerryBle.addListener("onData", ({ id, data }) => n.receive(id, fromBase64(data)));
  FerryBle.addListener("onState", ({ state: s, error }) => {
    if (s === "running") set({ status: "running", error: null });
    else if (s === "off") set({ status: "bluetooth-off", error: null });
    else if (s === "error") set({ status: "error", error });
  });

  const tag = Array.from({ length: 4 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, "0")).join("");
  announceTimer = setInterval(() => n.announce(), 45_000);
  // With Bluetooth off this waits, and the mesh comes up by itself when it is switched on.
  FerryBle.start(tag);
}

export function stop() {
  session++;
  FerryBle.removeAllListeners("onLink");
  FerryBle.removeAllListeners("onLinkLost");
  FerryBle.removeAllListeners("onData");
  FerryBle.removeAllListeners("onState");
  FerryBle.stop();
  if (announceTimer) clearInterval(announceTimer);
  announceTimer = null;
  for (const id of linkIds) node?.removeLink(id);
  linkIds.clear();
  set({ on: false, status: "idle", error: null, links: 0 });
}

/** Posts to everyone nearby. False if nobody is in range: public posts aren't stored, so it would be lost. */
export function sendPublic(text: string): boolean {
  if (!node || !text.trim() || state.links === 0) return false;
  addMessage(node.sendPublic(text.trim()));
  return true;
}

/** Private messages can always be written: they wait here until a phone can carry them. */
export function sendDirect(peer: string, text: string): boolean {
  if (!node || !text.trim()) return false;
  addMessage(node.sendDirect(peer, text.trim()));
  return true;
}

export function markRead(peer: string) {
  if (state.unread[peer]) set({ unread: { ...state.unread, [peer]: 0 } });
}

export function peerName(peer: string): string {
  return state.peers.find((p) => toHex(p.peerId) === peer)?.nickname ?? peer.slice(0, 8);
}
