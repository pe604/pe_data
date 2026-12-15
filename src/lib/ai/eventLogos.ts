import "server-only";
import { z } from "zod";
import { eventsVisionModel } from "@/lib/env";
import { MODELS } from "./models";
import { aiProvider } from "./provider";

// The events radar's image step (SPEC §15.14.1): one strip of up to 10 downscaled logos, read by the cheapest vision
// model, asked only for the organisation names. Never logs the images or the answer.

export const VISION_MODEL = eventsVisionModel || MODELS.basic;

const schema = {
  type: "object",
  additionalProperties: false,
  required: ["tiles"],
  properties: {
    tiles: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["tile", "names"],
        properties: { tile: { type: "integer" }, names: { type: "array", items: { type: "string" } } },
      },
    },
  },
};
const answer = z.object({ tiles: z.array(z.object({ tile: z.number().int(), names: z.array(z.string()) })) });

/** Organisation names per tile (1-based, left to right, top to bottom). A tile the model can't read gets none. */
export async function readLogoStrip(png: Buffer, tiles: number, opts: { signal?: AbortSignal } = {}): Promise<string[][]> {
  const system = [
    `The image is a grid of ${tiles} logos, numbered 1 to ${tiles} from left to right, then top to bottom, each in its own box.`,
    "For each box, give the name of the organisation whose logo it is, exactly as written in the logo. Only names you can read in the image: never guess from a symbol alone. A box with no readable name gets an empty list.",
  ].join("\n");
  const raw = await aiProvider().generateJson({
    purpose: "events_vision",
    system,
    prompt: "Read the organisation name in each box.",
    deck: { kind: "image", data: png, mime: "image/png", fileName: "logos.png" },
    jsonSchema: schema,
    model: VISION_MODEL,
    signal: opts.signal,
    maxTokens: 600,
  });
  const parsed = answer.parse(JSON.parse(raw));
  return Array.from({ length: tiles }, (_, i) =>
    (parsed.tiles.find((t) => t.tile === i + 1)?.names ?? [])
      .map((n) => n.trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, 3),
  );
}
