import type { Metadata, Viewport } from "next";
import { Hanken_Grotesk, Jost, Source_Serif_4 } from "next/font/google";
import { connection } from "next/server";
import { fundingOnly } from "@/lib/env";
import "./globals.css";

// SPEC §11: Hanken Grotesk for the UI and data (tabular figures), Jost for the wordmark, counts and titles,
// Source Serif 4 for long reading text (Funding letters, analyst reads).
const sans = Hanken_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  style: ["normal", "italic"],
  variable: "--font-sans",
  display: "swap",
});

// Variable font: no weight list (a fixed list trips a Turbopack font-loader bug on a clean build).
const display = Jost({
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
});

const serif = Source_Serif_4({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-serif",
  display: "swap",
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
    <html lang="en" className={`${sans.variable} ${display.variable} ${serif.variable}`} suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
