import ExpoModulesCore

/// iOS transport is not built yet (Android first). Reports unsupported so the app
/// can fall back to QR transfer and explain why mesh chat is unavailable.
public class FerryBleModule: Module {
  public func definition() -> ModuleDefinition {
    Name("FerryBle")
    Events("onLink", "onLinkLost", "onData", "onState")
    Function("isSupported") { false }
    Function("isEnabled") { false }
    Function("start") { (_: String) in }
    Function("stop") {}
    Function("send") { (_: String, _: String) -> Bool in false }
    Function("links") { [] as [[String: Any]] }
  }
}
