# Fonts

Served from the repo with `next/font/local` (src/app/layout.tsx), so a build never fetches from Google Fonts.

| File | Font | Weights | Source |
|---|---|---|---|
| `HankenGrotesk-latin.woff2` | Hanken Grotesk, normal | variable, used 400–700 | Google Fonts `hankengrotesk/v12`, latin subset |
| `HankenGrotesk-Italic-latin.woff2` | Hanken Grotesk, italic | variable, used 400–700 | Google Fonts `hankengrotesk/v12`, latin subset |
| `Jost-latin.woff2` | Jost | variable 100–900 | Google Fonts `jost/v20`, latin subset |
| `SourceSerif4-latin.woff2` | Source Serif 4 | variable, used 500–700 | Google Fonts `sourceserif4/v15`, latin subset |
| `SpaceGrotesk-latin.woff2` | Space Grotesk (reads, schema 4) | variable, used 500–700 | npm `@fontsource-variable/space-grotesk` 5.3.1 (Google Fonts file), latin subset |
| `Inter-latin.woff2` | Inter (reads, schema 4) | variable, used 400–700 | npm `@fontsource-variable/inter` 5.3.2 (Google Fonts file), latin subset |

The first four are the files `next/font/google` used to download for the same weights and subset.

All are under the SIL Open Font License 1.1, which allows bundling them with software (the licence text must go
with them: `OFL-*.txt`, copied from github.com/google/fonts, or from the npm package). None declares a Reserved Font Name.
