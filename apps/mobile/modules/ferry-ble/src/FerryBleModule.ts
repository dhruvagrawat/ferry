import { NativeModule, requireNativeModule } from "expo";
import type { FerryBleEvents, LinkEvent } from "./FerryBle.types";

declare class FerryBleModule extends NativeModule<FerryBleEvents> {
  isSupported(): boolean;
  isEnabled(): boolean;
  /** Start advertising + scanning. tagHex: 8 random hex chars for this session. */
  start(tagHex: string): void;
  stop(): void;
  /** Queue one frame (base64) on a link. */
  send(linkId: string, base64: string): boolean;
  links(): LinkEvent[];
}

export default requireNativeModule<FerryBleModule>("FerryBle");
