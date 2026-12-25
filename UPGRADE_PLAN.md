# Ferry upgrade plan

Status: **APPROVED on 24 Dec 2026** (all 8 phases, QR contacts, MIT licence).
All phases are built. What's left needs real phones: see `docs/two-phone-test.md`.

## Baseline (24 Dec 2026, Node 22)

| Check | Result |
|---|---|
| Core tests | 14 of 14 pass |
| Core, web and mobile typecheck | pass |
| Web production build | pass, 1 static page, about 230 KB of JS transferred |
| Mobile Android JS bundle | pass, 2.6 MB |
| expo-doctor | 18 of 20; the other 2 need Expo's servers, which this environment blocks |
| Lint | not set up |
| CI | none |
| Environment variables | none needed |
| Secrets in code or history | none found by a pattern search |

Not tested: anything over real Bluetooth. That needs two Android phones. The mobile screens
were reviewed from code only. The web page was checked at 1440px and 390px.

How each finding was checked: **[ran]** reproduced here, **[read]** found by reading the code
(plus platform docs where noted).

## Findings

### Critical: the Bluetooth mesh probably does not work on many phones
1. **[read]** The phone that accepts a connection never learns the negotiated packet size. The
   size arrives before the link is recorded, so it stays at 23 and every outgoing frame is
   dropped as too big. Messages would flow one way only.
   `FerryBleModule.kt:171-186`, `:313-315`, `apps/mobile/src/lib/ferry.ts:141`
2. **[read + docs + generated manifest]** On Android 12+, scan results need either location
   permission or a "never for location" flag. Ferry asks for neither, so it should find nobody.
   `app.json:22-28`, `ferry.ts:102-105`
3. **[read + generated manifest]** Android 11 and older need the legacy Bluetooth permissions,
   which are missing. The site promises Android 8+. `app.json:22-28`

### High
4. **[ran]** Malformed Bluetooth frames and QR codes throw instead of being ignored.
   `mesh.ts:185`, `frames.ts:41-45`, `fountain.ts:141-145`
5. **[ran]** Delivery receipts are not checked against the person the message was sent to.
   `mesh.ts:247-250`
6. **[ran]** A packet is marked as seen before its signature is checked, so a corrupted copy
   can block the real one. `mesh.ts:201-212`
7. **[ran]** An invalid peer key makes sending throw. `packet.ts:133`, `mesh.ts:159`
8. **[ran]** A message sent as a link drops is not resent when the same phone reconnects.
   `mesh.ts:127`, `:295`
9. **[ran]** Receipts are not stored and forwarded, so a sender who has moved away never sees
   "delivered". `mesh.ts:282`
10. **[read]** Sending while the mesh is off clears the text box and silently loses the message.
    `ferry.ts:170-178`, `Chat.tsx:34-38`
11. **[read]** Any mesh event re-renders the app and reopens the file picker during a QR send.
    `App.tsx:36`, `Files.tsx:35`, `:120`
12. **[ran]** In the web demo, tapping 7 of the 8 phones toggles the wrong one, because invisible
    range circles cover them. `MeshDemo.tsx:151-152`

### Medium
13. **[ran]** Memory limits are missing: stored packets, peers, partial frames and claimed QR file
    sizes. `mesh.ts:71-79`, `:285`, `frames.ts:50`, `fountain.ts:152-154`
14. **[ran]** An older announcement can overwrite a newer name. `mesh.ts:207`
15. **[read]** A failed Bluetooth write loses the frame and stalls the queue until the next send.
    `FerryBleModule.kt:317-319`
16. **[read]** Turning Bluetooth off and on is not noticed. Stopping the mesh leaves old links
    behind, and starting twice doubles listeners. `ferry.ts:129-168`, `FerryBleModule.kt:113-139`
17. **[read]** Android's back button leaves the app instead of closing a chat. `App.tsx:59`
18. **[read + docs]** The keyboard may cover the message box on Android. `Chat.tsx:41`
19. **[read]** Two people can use the same name with nothing in the chat header to tell them
    apart, and there is no "verified" mark. `Chat.tsx:49`
20. **[read]** The safety number is 12 digits (about 40 bits), which is short. `identity.ts:53`
21. **[ran]** The demo redraws constantly, even off screen (about 4,600 DOM changes in 10 s), and
    ignores reduced motion. Its phones can't be used by keyboard. `MeshDemo.tsx:91-105`, `:126`
22. **[read]** The download link follows the latest release but the checksum is fixed, so they
    will disagree after the next release. They match today. `page.tsx:3-5`
23. **[ran]** The site sends no security headers. `next.config.ts:3`
24. **[ran]** `npm audit`: 11 (2 critical, 2 high, 7 moderate). Both criticals are in the test
    runner, not in anything shipped.

### Low
25. No favicon (404), share image, sitemap or robots file.
26. Small tap targets (nav links are 18px high) and about 8px demo labels at 390px.
27. Disabled buttons in the app look enabled. Chat jumps to the bottom while reading history.
28. App version is 1.0.0 but the release is v0.1.0. No root LICENSE file.
29. "~10-60 m per hop" on the site has no source, so it should be labelled as an estimate.

## Design direction

Keep the dark/green identity and Geist; the brand already works. The weak spots are the generic
01/02/03 cards, long empty bands, a demo that starts blank, and a QR section that shows no QR.

- Demo: send one message automatically so the relay is visible at once, and show its hop path.
- QR section: a working in-browser demo made by the real encoder, with frames dropped on purpose.
- Tighter spacing, a clearer type scale and 44px touch targets.
- App: a mesh status bar on every screen and honest message states (waiting, sent, delivered).

## Comparable apps

- [Bitchat](https://github.com/permissionlesstech/bitchat/blob/main/WHITEPAPER.md): Noise XX
  sessions with forward secrecy. Ferry's biggest protocol gap.
- [Briar](https://briarproject.org/quick-start/): contacts added by scanning each other's QR code,
  which also proves identity. A good fit, since Ferry already has a scanner.
- Ferry's own strength: file transfer by QR with no radio at all.

Platform references: [Bluetooth permissions](https://developer.android.com/develop/connectivity/bluetooth/bt-permissions),
[keyboard handling](https://docs.expo.dev/guides/keyboard-handling/).

## Work items

Each phase ends with tests, typecheck and build, then a commit. The packet format stays the same,
so v0.1.0 phones remain compatible.

- [x] **1. Mesh core:** fix 4-9, 13, 14, with a failing test first for each
- [x] **2. Android Bluetooth:** fix 1-3, 15, 16
- [x] **3. App reliability:** fix 10, 11, 17, 18, 27
- [x] **4. App design:** status bar, message states, short id in chat header, verified mark (19)
- [x] **5. Website demo:** fix 12, 21, 26, automatic first message, hop path
- [x] **6. Website design:** QR demo, spacing, headers, icons, share image (22, 23, 25, 29)
- [x] **7. Tooling:** CI, lint, test runner upgrade, version alignment, README (24, 28)
- [x] **8. Final check:** before/after screenshots and a two-phone test checklist

## Results (25 Dec 2026)

| Check | Before | After |
|---|---|---|
| Core tests | 14 | 32 |
| Lint, typecheck, tests, web build from a clean clone | no lint | all pass |
| Android release build (ARM64) | not tried | succeeds, Bluetooth permissions confirmed in the APK |
| QR scans needed when 40% of frames are missed | 2.9x to 5x the ideal | 1.3x to 1.4x |
| Demo phones that respond to the right tap | 1 of 8 | 8 of 8 |
| Demo redraws while off screen | about 4,600 in 10 s | 0 in 5 s |
| npm audit | 11 (2 critical) | 8 (0 critical) |

The remaining audit items are inside Expo and react-native-svg and need upstream fixes.
App screens were tested in a browser with a simulated radio. **Real Bluetooth is still untested.**

## Owner's decisions

- A. Longer safety number (20): not approved, left unchanged
- B. QR contact adding: **approved**, built in phases 1 and 4
- C. Forward secrecy (Noise): separate project
- D. Saving chat history: not in this round
- E. Licence: **MIT**, added in phase 7
