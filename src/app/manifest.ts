import type { MetadataRoute } from "next";

// Web app manifest (2026-12-02): the name and logo a browser uses for a desktop shortcut or an installed app, so the
// shortcut shows the PE Desk logo, not the browser's. Served at /manifest.webmanifest; reveals nothing private.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Niveshaay PE Desk",
    short_name: "PE Desk",
    description: "The Niveshaay private equity team's desk for every deal",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0F3B3A", // the band: the splash screen of a home-screen install
    // The header band (SPEC §11 --band, light theme): a manifest takes plain colours, not CSS variables.
    theme_color: "#0F3B3A",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
