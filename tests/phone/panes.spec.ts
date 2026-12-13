import { expect, test, type Page } from "@playwright/test";

// Mobile Phase 3: unfolded foldables and tablets show the list and the open company side by side; a fold or rotation
// keeps the open company, its tab and a comment draft. Made-up companies only.

const project = () => test.info().project.name;
// Medium and expanded, not held sideways (see the WANT map in shell.spec.ts)
const TWO = ["duo-inner", "duo-inner-land", "fold-inner", "ipad-mini", "ipad-11", "android-tab", "ipad-11-land", "ipad-13"];
const twoPanes = () => TWO.includes(project());
const list = (page: Page) => page.getByRole("list", { name: "Companies" });
const drawer = (page: Page) => page.locator(".drawer.open");
const sheet = (page: Page) => page.locator(".sheet-root [role=dialog]");

test("two panes: the list stays usable beside the open company", async ({ page }) => {
  test.skip(!twoPanes(), "two-pane layouts only");
  await page.goto("/");
  await list(page).getByRole("button", { name: "Kestrel Foods", exact: true }).click();
  await expect(drawer(page).locator(".pd-name")).toHaveText("Kestrel Foods");
  await expect(page.locator("#app")).toHaveAttribute("data-pane", "");
  const vp = page.viewportSize() ?? { width: 0, height: 0 };
  const d = await drawer(page).boundingBox();
  const l = await list(page).boundingBox();
  // The company on the right, the list on the left, side by side and not overlapping
  await expect.poll(async () => Math.round(((await drawer(page).boundingBox())?.x ?? 0) + ((await drawer(page).boundingBox())?.width ?? 0))).toBe(vp.width);
  expect(d?.width ?? 0).toBeLessThan(vp.width * 0.7);
  expect((l?.x ?? 0) + (l?.width ?? 0)).toBeLessThanOrEqual((d?.x ?? 0) + 2);
  await expect(page.locator(".scrim.open")).toHaveCount(0);
  // Tapping another company in the list switches the pane
  await list(page).getByRole("button", { name: "Dune Textiles", exact: true }).click();
  await expect(drawer(page).locator(".pd-name")).toHaveText("Dune Textiles");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("keyboard: arrow keys step through the list, Esc closes", async ({ page }) => {
  test.skip(!twoPanes(), "two-pane layouts only");
  await page.goto("/");
  const names = list(page).locator("li.drow[data-id] .dr-name");
  await expect(names.nth(2)).toBeVisible();
  const first = (await names.nth(0).textContent()) ?? "";
  const second = (await names.nth(1).textContent()) ?? "";
  await names.nth(0).click();
  await expect(drawer(page).locator(".pd-name")).toHaveText(first);
  await drawer(page).getByRole("button", { name: "Close company file" }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(drawer(page).locator(".pd-name")).toHaveText(second);
  await page.keyboard.press("ArrowUp");
  await expect(drawer(page).locator(".pd-name")).toHaveText(first);
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toHaveCount(0);
});

test("folding and unfolding keeps the open company, its tab and the comment draft", async ({ page }) => {
  test.skip(project() !== "fold-inner", "once, on the foldable");
  await page.goto("/");
  await list(page).getByRole("button", { name: "Kestrel Foods", exact: true }).click();
  await drawer(page).getByRole("tab", { name: /^Activity/ }).click();
  await drawer(page).getByRole("button", { name: "Comment", exact: true }).click();
  await sheet(page).getByLabel("New comment").fill("A made-up draft that survives a fold");
  // Fold to the cover screen
  await page.setViewportSize({ width: 382, height: 618 });
  await expect(page.locator("#app")).toHaveAttribute("data-layout", "compact");
  await expect(drawer(page).locator(".pd-name")).toHaveText("Kestrel Foods");
  await expect(drawer(page)).toHaveClass(/drawer-phone/);
  await expect(drawer(page)).not.toHaveClass(/drawer-pane/);
  await expect(sheet(page).getByLabel("New comment")).toHaveValue("A made-up draft that survives a fold");
  // Close the composer; the draft stays for next time
  await page.goBack();
  await expect(sheet(page)).toHaveCount(0);
  await expect(drawer(page).getByRole("tab", { selected: true })).toHaveText(/^Activity/);
  // Unfold again
  await page.setViewportSize({ width: 984, height: 1092 });
  await expect(page.locator("#app")).toHaveAttribute("data-layout", "expanded");
  await expect(drawer(page)).toHaveClass(/drawer-pane/);
  await expect(drawer(page).getByRole("tab", { selected: true })).toHaveText(/^Activity/);
  await drawer(page).getByRole("button", { name: "Comment", exact: true }).click();
  await expect(sheet(page).getByLabel("New comment")).toHaveValue("A made-up draft that survives a fold");
  // And after a reload of the same tab
  await page.reload();
  await list(page).getByRole("button", { name: "Kestrel Foods", exact: true }).click();
  await drawer(page).getByRole("button", { name: "Comment", exact: true }).click();
  await expect(sheet(page).getByLabel("New comment")).toHaveValue("A made-up draft that survives a fold");
  await sheet(page).getByLabel("New comment").fill("");
});

test("one pane on phones and the desktop drawer on computers", async ({ page }) => {
  test.skip(twoPanes(), "single-pane layouts only");
  await page.goto("/");
  await page.getByRole("button", { name: "Kestrel Foods", exact: true }).locator("visible=true").first().click();
  await expect(drawer(page)).not.toHaveClass(/drawer-pane/);
  await expect(page.locator("#app")).not.toHaveAttribute("data-pane", /.*/);
});
