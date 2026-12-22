import { NativeModule, registerWebModule } from "expo";
import type { FerryBleEvents, LinkEvent } from "./FerryBle.types";

/** Browsers can't run a BLE mesh; everything reports unsupported. */
class FerryBleModule extends NativeModule<FerryBleEvents> {
  isSupported() {
    return false;
  }
  isEnabled() {
    return false;
  }
  start() {}
  stop() {}
  send() {
    return false;
  }
  links(): LinkEvent[] {
    return [];
  }
}

export default registerWebModule(FerryBleModule, "FerryBle");
