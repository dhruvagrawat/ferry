# Ferry

Offline, end-to-end encrypted mesh messaging over Bluetooth LE, plus air-gapped file
transfer as a stream of QR codes. No servers, no accounts.

Site: https://ferry.dhruvagrawat.com

## Layout

| Path | What |
|---|---|
| `packages/core` | Protocol in TypeScript: identities, signed/encrypted packets, mesh relay (dedupe, TTL, store-and-forward, peer exchange, receipts), BLE framing, QR contacts, LT fountain codes for QR files |
| `apps/web` | Landing site (Next.js 16) with an in-browser mesh and QR transfer, both running the real core |
| `apps/mobile` | Expo SDK 58 app. `modules/ferry-ble` is the native BLE transport (Kotlin; iOS is a stub for now) |

## Protocol v1

- Identity: Ed25519 (signing) + X25519 (key agreement); peer id = sha256(signing key)[0..8]
- Every packet is Ed25519-signed (ttl excluded so relays can decrement it)
- Direct messages: X25519 → HKDF-SHA256 → XChaCha20-Poly1305, AAD = sender|recipient|id
- Flood routing with TTL 7 and a seen-id cache. A packet only claims its id once its signature checks out
- Store-and-forward: relays hold messages and receipts for 15 min (500 at most); the sender keeps its own for 24 h
- A receipt counts only if it comes from the person the message was sent to
- QR contact: `FERRYID1:` + base64 of a signed announce. Scanning it gives you the person's real keys
- Known limits: static keys (no forward secrecy yet: Noise XX is next), metadata (who talks to
  whom by short id) is visible to relays, public room is signed not encrypted, and the mesh only
  runs reliably while the app is open

## Run

Node 22 or newer.

```bash
npm install
npm test             # core protocol tests
npm run lint
npm run typecheck    # all packages
npm run web          # site on :3500
cd apps/mobile && npx eas-cli@latest build -p android --profile preview   # installable APK
```

BLE needs a real Android phone (two, to chat). Expo Go can't load the native module; use the
EAS build. Work through [the two-phone checklist](docs/two-phone-test.md) before each release.

## Releasing the app

1. Build the APK, upload it to a GitHub release as `ferry.apk`.
2. Update version, size, link and checksum together in `apps/web/lib/site.ts`.

## Deploying the site

Vercel project `ferry` (dhruvagrawatcom team), root `apps/web`. Deploy from a git-free copy
(`git archive HEAD`), because the team blocks deploys whose commit author isn't a member.

## Licence

[MIT](LICENSE)
