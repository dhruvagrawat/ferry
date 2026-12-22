# Ferry

Offline, end-to-end encrypted mesh messaging over Bluetooth LE, plus air-gapped file
transfer as a stream of QR codes. No servers, no accounts.

Site: https://ferry.dhruvagrawat.com

## Layout

| Path | What |
|---|---|
| `packages/core` | Protocol in TypeScript: identities, signed/encrypted packets, mesh relay (dedupe, TTL, store-and-forward, peer exchange, receipts), BLE framing, LT fountain codes for QR. `npm test` |
| `apps/web` | Landing site (Next.js 16) with a live in-browser mesh running the real core |
| `apps/mobile` | Expo SDK 58 app. `modules/ferry-ble` is the native BLE transport (Kotlin; iOS is a stub for now) |

## Protocol v1

- Identity: Ed25519 (signing) + X25519 (key agreement); peer id = sha256(signing key)[0..8]
- Every packet is Ed25519-signed (ttl excluded so relays can decrement it)
- Direct messages: X25519 → HKDF-SHA256 → XChaCha20-Poly1305, AAD = sender|recipient|id
- Flood routing with TTL 7, seen-id cache, store-and-forward for 15 min, signed delivery receipts
- Known limits: static keys (no forward secrecy yet: Noise XX is next), metadata (who talks to
  whom by short id) is visible to relays, public room is signed not encrypted

## Run

```bash
npm install
npm test                       # core protocol tests
npm run web                    # site on :3500
cd apps/mobile && npx eas-cli@latest build -p android --profile preview   # installable APK
```

BLE needs a real Android phone (two, to chat). Expo Go can't load the native module; use the
EAS build.

## Deploying the site

Vercel project `ferry` (dhruvagrawatcom team), root `apps/web`. Deploy from a git-free copy
(`git archive HEAD`), because the team blocks deploys whose commit author isn't a member.
