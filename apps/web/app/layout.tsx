import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const sans = Geist({ subsets: ["latin"], variable: "--font-geist" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });

export const metadata: Metadata = {
  metadataBase: new URL("https://ferry.dhruvagrawat.com"),
  title: "Ferry: messages and files with no internet",
  description:
    "Ferry is an offline, end-to-end encrypted mesh messenger. Phones relay each other's messages over Bluetooth, and files move between devices as a stream of QR codes. No servers, no accounts, no signal needed.",
  openGraph: {
    title: "Ferry: messages and files with no internet",
    description: "Offline, encrypted mesh messaging over Bluetooth, and air-gapped file transfer by QR.",
    url: "https://ferry.dhruvagrawat.com",
    siteName: "Ferry",
    type: "website",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body className="min-h-dvh font-sans">{children}</body>
    </html>
  );
}
