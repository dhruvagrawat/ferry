/** Sent when a link is ready, and again if its MTU changes. */
export type LinkEvent = { id: string; mtu: number };
export type LinkLostEvent = { id: string };
export type DataEvent = { id: string; data: string };
/** "off" means Bluetooth is switched off; the mesh resumes by itself when it is switched on. */
export type StateEvent = { state: "running" | "stopped" | "off" | "error"; error: string | null };

export type FerryBleEvents = {
  onLink: (e: LinkEvent) => void;
  onLinkLost: (e: LinkLostEvent) => void;
  onData: (e: DataEvent) => void;
  onState: (e: StateEvent) => void;
};
