import MeshDemo from "@/components/MeshDemo";

const APK = "https://github.com/dhruvagrawat/ferry/releases/latest/download/ferry.apk";
const REPO = "https://github.com/dhruvagrawat/ferry";
const APK_SHA256 = "5ecf6a97ee1b9c310e83dfa28718c69dd0ab26be1c86978cef409b4ab5e5255b";

const STEPS = [
  {
    k: "01",
    title: "Every phone is a relay",
    body: "Ferry talks to phones within Bluetooth range. Each one passes your message on, up to seven hops, so it can cross a stadium, a campus or a blacked-out neighbourhood without a single tower.",
  },
  {
    k: "02",
    title: "Only the recipient can read it",
    body: "Private messages are encrypted on your phone with XChaCha20-Poly1305 and a key only you and the recipient can derive. Relays carry ciphertext they cannot open, and every packet is signed so nobody can pretend to be you.",
  },
  {
    k: "03",
    title: "Nobody in range? It waits",
    body: "Phones hold messages for people who are out of range and hand them over when they come back. You get a signed receipt when it lands.",
  },
];

const FACTS = [
  ["Servers", "None"],
  ["Accounts", "None: your identity is a key pair made on the phone"],
  ["Range", "~10–60 m per hop, up to 7 hops"],
  ["Signatures", "Ed25519 on every packet"],
  ["Encryption", "X25519 + HKDF-SHA256 + XChaCha20-Poly1305"],
  ["Files", "Fountain-coded QR stream, SHA-256 verified"],
];

export default function Home() {
  return (
    <main className="relative overflow-hidden">
      <div className="grid-bg pointer-events-none absolute inset-x-0 top-0 h-[720px]" aria-hidden />

      <header className="relative mx-auto flex max-w-6xl items-center justify-between px-5 py-5 md:px-8">
        <span className="font-mono text-sm tracking-[0.3em]">FERRY</span>
        <nav className="flex items-center gap-5 font-mono text-[12px] text-mute">
          <a href="#demo" className="hover:text-paper">Demo</a>
          <a href="#qr" className="hover:text-paper">Files</a>
          <a href="#security" className="hover:text-paper">Security</a>
          <a href="#download" className="rounded-md border border-line px-3 py-1.5 text-paper hover:border-signal">Download</a>
        </nav>
      </header>

      <section className="relative mx-auto max-w-6xl px-5 pb-16 pt-14 md:px-8 md:pt-24">
        <p className="font-mono text-[12px] uppercase tracking-[0.25em] text-signal">
          <span className="blink mr-2 inline-block h-2 w-2 rounded-full bg-signal align-middle" />
          No signal required
        </p>
        <h1 className="mt-6 max-w-4xl text-[clamp(2.6rem,7vw,5.6rem)] font-semibold leading-[0.95] tracking-[-0.04em]">
          Messages that find their way when the internet doesn&apos;t.
        </h1>
        <p className="mt-7 max-w-2xl text-lg leading-relaxed text-mute">
          Ferry is an offline, end-to-end encrypted messenger. Nearby phones carry each other&apos;s messages over Bluetooth, hop by hop.
          Files move between devices as a stream of QR codes. No servers, no accounts, no SIM.
        </p>
        <div className="mt-9 flex flex-wrap gap-3">
          <a href="#demo" className="rounded-md bg-signal px-5 py-3 text-sm font-semibold text-ink hover:brightness-110">
            Try the live mesh
          </a>
          <a href="#download" className="rounded-md border border-line px-5 py-3 text-sm font-semibold hover:border-signal">
            Download for Android
          </a>
        </div>
      </section>

      <section id="demo" className="relative mx-auto max-w-6xl scroll-mt-6 px-5 pb-24 md:px-8">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-2xl font-semibold tracking-tight">Watch a message cross the mesh</h2>
          <p className="max-w-md text-sm text-mute">
            Eight simulated phones running Ferry&apos;s real protocol in your browser: real keys, real encryption, real relaying.
          </p>
        </div>
        <MeshDemo />
      </section>

      <section className="border-t border-line">
        <div className="mx-auto grid max-w-6xl gap-px px-5 py-20 md:grid-cols-3 md:px-8">
          {STEPS.map((s) => (
            <div key={s.k} className="p-1 md:pr-8">
              <span className="font-mono text-[12px] text-signal">{s.k}</span>
              <h3 className="mt-3 text-xl font-semibold tracking-tight">{s.title}</h3>
              <p className="mt-3 leading-relaxed text-mute">{s.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="qr" className="scroll-mt-6 border-t border-line">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-20 md:grid-cols-2 md:px-8">
          <div>
            <p className="font-mono text-[12px] uppercase tracking-[0.25em] text-amber">Air-gapped files</p>
            <h2 className="mt-4 text-3xl font-semibold tracking-tight">Send a file with nothing but a screen and a camera.</h2>
          </div>
          <div className="space-y-4 leading-relaxed text-mute">
            <p>
              One phone shows a looping stream of QR codes; the other points its camera at it. Ferry uses a fountain code, so the
              receiver can rebuild the file from almost any frames it happens to catch. A blurry or missed frame never means starting over.
            </p>
            <p>
              No Wi-Fi, no Bluetooth pairing, no cable, and nothing for a network to intercept. The file is checked against a SHA-256 hash
              before it is saved.
            </p>
          </div>
        </div>
      </section>

      <section id="security" className="scroll-mt-6 border-t border-line">
        <div className="mx-auto max-w-6xl px-5 py-20 md:px-8">
          <h2 className="text-3xl font-semibold tracking-tight">What Ferry protects, and what it doesn&apos;t</h2>
          <dl className="mt-10 grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
            {FACTS.map(([k, v]) => (
              <div key={k} className="bg-ink p-5">
                <dt className="font-mono text-[11px] uppercase tracking-wider text-mute">{k}</dt>
                <dd className="mt-2 text-[15px]">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-10 grid gap-6 text-[15px] leading-relaxed text-mute md:grid-cols-2">
            <p>
              <span className="text-paper">Protected:</span> the content of private messages, from relays and anyone listening to the radio.
              Forged or altered packets are rejected. Compare the safety number with a friend once, in person, to rule out an impostor.
            </p>
            <p>
              <span className="text-paper">Not hidden:</span> that you are using Ferry, roughly who is nearby, and which short IDs talk to
              which. Public room messages are signed, not encrypted. Version 1 uses static keys, so it has no forward secrecy yet; a Noise
              handshake is next on the roadmap.
            </p>
          </div>
        </div>
      </section>

      <section id="download" className="scroll-mt-6 border-t border-line">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-20 md:grid-cols-2 md:px-8">
          <div>
            <p className="font-mono text-[12px] uppercase tracking-[0.25em] text-signal">Development build</p>
            <h2 className="mt-4 text-3xl font-semibold tracking-tight">Get Ferry for Android</h2>
            <p className="mt-4 leading-relaxed text-mute">
              Ferry isn&apos;t on Google Play. Download the app straight from here; it&apos;s an early build, so expect rough edges.
              You need two phones with Ferry to chat. iPhone support is on the way; QR file transfer is already built.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href={APK} className="rounded-md bg-signal px-5 py-3 text-sm font-semibold text-ink hover:brightness-110">
                Download APK · v0.1.0 · 97 MB
              </a>
              <a href={REPO} className="rounded-md border border-line px-5 py-3 text-sm font-semibold hover:border-signal">
                Source on GitHub
              </a>
            </div>
          </div>
          <div className="rounded-xl border border-line bg-panel/80 p-6">
            <ol className="space-y-4 text-[15px] leading-relaxed text-mute">
              <li><span className="mr-2 font-mono text-signal">1</span>Open this page on your Android phone (8.0 or newer) and tap Download APK.</li>
              <li><span className="mr-2 font-mono text-signal">2</span>Open the file. If Android asks, allow your browser to install unknown apps.</li>
              <li><span className="mr-2 font-mono text-signal">3</span>Pick a name, allow Nearby devices, and you&apos;re on the mesh.</li>
            </ol>
            <p className="mt-6 break-all font-mono text-[11px] leading-relaxed text-mute">SHA-256 {APK_SHA256}</p>
          </div>
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-8 font-mono text-[12px] text-mute md:px-8">
          <span>Ferry · built by Dhruv Agrawat</span>
          <span className="flex gap-5">
            <a href={REPO} className="hover:text-paper">GitHub</a>
            <a href="https://www.dhruvagrawat.com" className="hover:text-paper">dhruvagrawat.com</a>
          </span>
        </div>
      </footer>
    </main>
  );
}
