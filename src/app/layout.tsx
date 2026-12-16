import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { connection } from "next/server";
import { fundingOnly } from "@/lib/env";
import "./globals.css";

// SPEC §11: Hanken Grotesk for the UI and data (tabular figures), Jost for the wordmark, counts and titles,
// Source Serif 4 for long reading text (Funding letters, analyst reads).
// Served from src/app/fonts (latin subset, SIL Open Font License, see its README), not next/font/google: a clean
// build fetching from Google failed on Next 16.3.6 ("next/font/google queries have exactly one entry"). All the
// files are variable fonts; the weight ranges are the weights the app used from Google, so nothing renders differently.
const sans = localFont({
  src: [
    { path: "./fonts/HankenGrotesk-latin.woff2", weight: "400 700", style: "normal" },
    { path: "./fonts/HankenGrotesk-Italic-latin.woff2", weight: "400 700", style: "italic" },
  ],
  variable: "--font-sans",
  display: "swap",
});

const display = localFont({
  src: [{ path: "./fonts/Jost-latin.woff2", weight: "100 900", style: "normal" }],
  variable: "--font-display",
  display: "swap",
});

const serif = localFont({
  src: [{ path: "./fonts/SourceSerif4-latin.woff2", weight: "500 700", style: "normal" }],
  variable: "--font-serif",
  display: "swap",
  adjustFontFallback: "Times New Roman",
});

// The read's own pair (SPEC §17.10, schema 4): Space Grotesk for what it says, Inter for what that rests on. Not
// preloaded, so no other page fetches them.
const readDisplay = localFont({
  src: [{ path: "./fonts/SpaceGrotesk-latin.woff2", weight: "500 700", style: "normal" }],
  variable: "--font-read-display",
  display: "swap",
  preload: false,
});

const readSans = localFont({
  src: [{ path: "./fonts/Inter-latin.woff2", weight: "400 700", style: "normal" }],
  variable: "--font-read-sans",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: fundingOnly ? "Niveshaay Funding Tracker" : "Niveshaay PE Desk",
  description: fundingOnly ? "Indian startup and growth equity rounds, with a monthly letter" : "The Niveshaay private equity team's desk for every deal",
  robots: { index: false, follow: false },
  // The PE Desk logo (2026-12-02): browser tab, phone home screen.
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/icon-512.png", type: "image/png", sizes: "512x512" },
    ],
    // Safari (iPhone, iPad "Add to Home Screen", Mac "Add to Dock") uses these, never the manifest: opaque, 180px.
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
    other: [{ rel: "apple-touch-icon-precomposed", url: "/apple-touch-icon-precomposed.png", sizes: "180x180" }],
  },
  // A home-screen icon opens as its own app, named PE Desk.
  appleWebApp: { capable: true, title: "PE Desk", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Render every page per request so the CSP nonce from src/proxy.ts is applied (static pages can't get one).
  await connection();
  return (
    // suppressHydrationWarning: browser extensions (QuillBot, Grammarly) add attributes to <html> before React loads.
    // It only affects this element's attributes, not the app below it.
    <html lang="en" className={`${sans.variable} ${display.variable} ${serif.variable} ${readDisplay.variable} ${readSans.variable}`} suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
