import { toBlob } from "html-to-image";

// A result image as a PNG (SPEC §15.24): drawn from the same node as the preview, at 2× (1600 px wide), after the fonts
// have loaded. The preview may be scaled down by its wrapper; the node itself is drawn at its own 800 px.
export async function nodePng(node: HTMLElement): Promise<Blob> {
  await document.fonts.ready;
  const blob = await toBlob(node, {
    pixelRatio: 2,
    backgroundColor: "#FFFFFF",
    width: node.offsetWidth,
    height: node.offsetHeight,
    // The maker's in-place editing marks never go into the file.
    filter: (n) => !(n instanceof HTMLElement && n.dataset.noExport === "1"),
    style: { transform: "none", margin: "0" },
  });
  if (!blob) throw new Error("The image could not be drawn. Try again.");
  return blob;
}
