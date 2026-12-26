import { PacketType, MAX_TTL, createIdentity, encode, newPacketId, publicOf, seal, sign, toHex, utf8 } from "@ferry/core";
import MeshDemo from "@/components/MeshDemo";
import QrDemo from "@/components/QrDemo";
import { RELEASE, REPO } from "@/lib/site";

const MESSAGE = "Meet at the north gate, 6pm";

/** A real Ferry packet, sealed with throwaway keys when the site is built. */
function sealedExample() {
  const [asha, hana] = [createIdentity("Asha"), createIdentity("Hana")];
  const id = newPacketId();
  const p = sign(asha, {
    type: PacketType.Direct,
    ttl: MAX_TTL,
    id,
    recipient: hana.peerId,
    timestamp: Date.now(),
    payload: seal(asha, publicOf(hana), id, utf8.encode(MESSAGE)),
  });
  return { from: toHex(p.sender), to: toHex(p.recipient), payload: toHex(p.payload), bytes: encode(p).length };
}

const FACTS = [
  ["Servers", "None"],
  ["Accounts", "None. Your identity is a key pair made on the phone"],
  ["Range", "Up to 7 hops. Each hop is often tens of metres, less through walls"],
  ["Signatures", "Ed25519 on every packet"],
  ["Encryption", "X25519, HKDF-SHA256 and XChaCha20-Poly1305"],
  ["Files", "QR stream with a fountain code, SHA-256 verified"],
];

const wrap = "mx-auto max-w-6xl px-5 md:px-8";
const h2 = "text-balance text-3xl font-semibold leading-tight tracking-tight md:text-4xl";
const primary = "inline-flex min-h-12 items-center rounded-md bg-signal px-5 text-sm font-semibold text-ink hover:brightness-110";
const secondary = "inline-flex min-h-12 items-center rounded-md border border-line px-5 text-sm font-semibold hover:border-signal";
const navLink = "inline-flex min-h-11 items-center hover:text-paper";

export default function Home() {
  const packet = sealedExample();
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:rounded-md focus:bg-signal focus:px-4 focus:py-3 focus:text-ink">
        Skip to content
      </a>
      <div className="grid-bg pointer-events-none absolute inset-x-0 top-0 h-[720px]" aria-hidden />

      <header className={`relative flex items-center justify-between py-4 ${wrap}`}>
        <span className="font-mono text-sm tracking-[0.3em]">FERRY</span>
        <nav className="flex items-center gap-4 text-sm text-mute sm:gap-6" aria-label="Main">
          <a href="#demo" className={`${navLink} max-sm:hidden`}>Demo</a>
          <a href="#qr" className={navLink}>Files</a>
          <a href="#security" className={navLink}>Security</a>
          <a href="#download" className="inline-flex min-h-11 items-center rounded-md border border-line px-4 text-paper hover:border-signal">Download</a>
        </nav>
      </header>

      <main id="main" className="relative">
        <section className={`pb-14 pt-12 md:pt-20 ${wrap}`}>
          <h1 className="max-w-4xl text-balance text-[clamp(2.6rem,7vw,5.4rem)] font-semibold leading-[0.97] tracking-[-0.04em]">
            Messages that find their way when the internet doesn&rsquo;t.
          </h1>
          <p className="mt-6 max-w-2xl text-pretty text-lg leading-relaxed text-mute">
            Ferry is an offline, end-to-end encrypted messenger. Nearby phones carry each other&rsquo;s messages over Bluetooth, hop by hop.
            Files cross between screens as a stream of QR codes. No servers, no accounts, no SIM.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href="#download" className={primary}>Download for Android</a>
            <a href="#demo" className={secondary}>See it work</a>
          </div>
        </section>

        <section id="demo" className={`scroll-mt-6 pb-20 ${wrap}`}>
          <div className="mb-6 grid items-end gap-3 md:grid-cols-2">
            <h2 className={h2}>Watch a message cross the mesh</h2>
            <p className="max-w-md text-[15px] leading-relaxed text-mute md:justify-self-end">
              Eight simulated phones running Ferry&rsquo;s real protocol in your browser. Move Femi away to force a detour, or Eli to cut the mesh in two, then send again.
            </p>
          </div>
          <MeshDemo />
        </section>

        <section className="border-t border-line bg-panel/50">
          <div className={`grid gap-12 py-20 lg:grid-cols-[5fr_7fr] ${wrap}`}>
            <div>
              <h2 className={h2}>Strangers carry it. Only your friend can read it.</h2>
              <p className="mt-5 leading-relaxed text-mute">
                Your phone seals each private message with a key only you and the recipient can work out. Every phone in between passes on
                bytes it can&rsquo;t open, and each packet is signed, so altered or forged ones are thrown away.
              </p>
              <h3 className="mt-8 text-lg font-semibold">Nobody in range? It waits.</h3>
              <p className="mt-2 leading-relaxed text-mute">
                Phones hold a message for people who have wandered off and hand it over when they return. You get a signed receipt when it lands.
              </p>
            </div>
            <div className="grid content-start gap-3">
              <div className="rounded-xl border border-line bg-ink p-5">
                <p className="text-[13px] text-mute">What Asha writes, and Hana reads</p>
                <p className="mt-2 text-xl">{MESSAGE}</p>
              </div>
              <div className="rounded-xl border border-line bg-ink p-5">
                <p className="text-[13px] text-mute">What every phone in between sees</p>
                <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 font-mono text-[13px] leading-relaxed">
                  <dt className="text-mute">from</dt>
                  <dd>{packet.from}</dd>
                  <dt className="text-mute">to</dt>
                  <dd>{packet.to}</dd>
                  <dt className="text-mute">body</dt>
                  <dd className="break-all text-amber">{packet.payload}</dd>
                </dl>
                <p className="mt-4 text-[13px] text-mute">A real {packet.bytes}-byte Ferry packet, sealed with throwaway keys when this page was built.</p>
              </div>
            </div>
          </div>
        </section>

        <section id="qr" className="scroll-mt-6 border-t border-line">
          <div className={`grid items-center gap-12 py-20 lg:grid-cols-[5fr_7fr] ${wrap}`}>
            <div>
              <h2 className={h2}>Send a file with just a screen and a camera</h2>
              <p className="mt-5 leading-relaxed text-mute">
                One phone plays a stream of QR codes and the other watches. Each code mixes several pieces of the file, so the receiver can
                rebuild it from almost any frames it catches. A blurry one never means starting over.
              </p>
              <p className="mt-4 leading-relaxed text-mute">
                No Wi-Fi, no pairing, no cable. It works in airplane mode, for files up to 256 KB.
              </p>
            </div>
            <QrDemo />
          </div>
        </section>

        <section id="security" className="scroll-mt-6 border-t border-line bg-panel/50">
          <div className={`py-20 ${wrap}`}>
            <h2 className={h2}>What Ferry protects, and what it doesn&rsquo;t</h2>
            <div className="mt-8 grid gap-8 leading-relaxed md:grid-cols-2">
              <div className="border-t-2 border-signal pt-5">
                <h3 className="text-lg font-semibold">Protected</h3>
                <p className="mt-2 text-mute">
                  The content of private messages, from relays and anyone listening to the radio. Forged or altered packets are rejected.
                  Compare safety numbers with a friend in person to rule out an impostor.
                </p>
              </div>
              <div className="border-t-2 border-amber pt-5">
                <h3 className="text-lg font-semibold">Not hidden</h3>
                <p className="mt-2 text-mute">
                  That you use Ferry, roughly who is nearby, and which short IDs talk to each other. Public room messages are signed, not
                  encrypted. There is no forward secrecy yet: someone who steals your keys could read private messages they recorded earlier.
                </p>
              </div>
            </div>
            <dl className="mt-12 grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
              {FACTS.map(([k, v]) => (
                <div key={k} className="border-t border-line py-4">
                  <dt className="text-[13px] text-mute">{k}</dt>
                  <dd className="mt-1 text-[15px]">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section id="download" className="scroll-mt-6 border-t border-line">
          <div className={`grid gap-12 py-20 lg:grid-cols-[5fr_7fr] ${wrap}`}>
            <div>
              <h2 className={h2}>Get Ferry for Android</h2>
              <p className="mt-5 leading-relaxed text-mute">
                This is an early test build, not on Google Play. Bluetooth chat needs two phones and is still being tested across Android
                versions, so it may not connect on every phone. There is no iPhone app yet.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <a href={RELEASE.apk} className={primary}>Download APK ({RELEASE.version}, {RELEASE.size})</a>
                <a href={REPO} className={secondary}>Source on GitHub</a>
              </div>
            </div>
            <div className="rounded-xl border border-line bg-panel/80 p-6">
              <ol className="list-decimal space-y-3 pl-5 leading-relaxed text-mute marker:text-signal">
                <li className="pl-2">Open this page on an Android phone (8.0 or newer) and tap Download APK.</li>
                <li className="pl-2">Open the file. If Android asks, allow your browser to install unknown apps.</li>
                <li className="pl-2">Pick a name and allow the Bluetooth permission.</li>
              </ol>
              <div className="mt-6 border-t border-line pt-5">
                <p className="text-[13px] text-mute">SHA-256 of the {RELEASE.version} file</p>
                <p className="mt-1 break-all font-mono text-[13px] leading-relaxed">{RELEASE.sha256}</p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className={`flex flex-wrap items-center justify-between gap-x-6 py-6 text-sm text-mute ${wrap}`}>
          <span>Ferry, built by Dhruv Agrawat</span>
          <span className="flex gap-6">
            <a href={REPO} className={navLink}>GitHub</a>
            <a href="https://www.dhruvagrawat.com" className={navLink}>dhruvagrawat.com</a>
          </span>
        </div>
      </footer>
    </>
  );
}
