import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { Providers } from "@/components/providers";
import "@/styles/base.css";
import "@/styles/landing.css";
import "@/styles/app.css";
import "@/styles/extra.css";

// Bundled, so a build never depends on a font service. Licence: src/fonts/LICENSE.txt
const inter = localFont({ src: "../fonts/inter.woff2", weight: "100 900", variable: "--font-inter" });
const geist = localFont({ src: "../fonts/geist.woff2", weight: "100 900", variable: "--font-geist" });
const mono = localFont({ src: "../fonts/geist-mono.woff2", weight: "100 900", variable: "--font-mono" });

export const metadata: Metadata = { title: { default: "Trezo", template: "%s · Trezo" }, description: "The shared treasury no one can move alone. On Stellar Testnet." };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection(); // rendered per request, so every script carries a fresh nonce
  return <html lang="en" className={`${inter.variable} ${geist.variable} ${mono.variable}`}><body><Providers>{children}</Providers></body></html>;
}
