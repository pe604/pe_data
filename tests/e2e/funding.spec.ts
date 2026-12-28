import { expect, test, type Page } from "@playwright/test";

// Funding v2 (SPEC §15.16.1) on the made-up rounds from auth.setup.ts: the US view, India pull, the theme radar,
// Form D filings, sub-sectors and this month's changes.

// The seed's rounds, column and changes are last month's; the tab opens on the last 3 months (SPEC §15.16.2),
// which has no column, no changes strip and too little history for heating or cooling, so open last month.
function seedMonth() {
  const last = new Date();
  last.setUTCDate(1);
  last.setUTCMonth(last.getUTCMonth() - 1);
  return last.toISOString().slice(0, 7);
}

async function openFunding(page: Page, us = false) {
  await page.goto(`/?view=funding&period=${seedMonth()}${us ? "&region=us" : ""}`);
  await expect(page.getByRole("region", { name: "Key figures" })).toBeVisible();
}

test("funding v2: US toggle, India pull, radar, Form D and the URL", async ({ page }) => {
  await openFunding(page);
  await expect(page.getByRole("heading", { level: 1, name: "Funding" })).toBeVisible();
  await page.getByRole("button", { name: "Show US rounds" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Funding: United States" })).toBeVisible();
  await expect(page).toHaveURL(/region=us/);

  const kpis = page.getByRole("region", { name: "Key figures" });
  await expect(kpis).toContainText("Filed, not announced");
  await expect(kpis).toContainText("SEC Form D");

  const radar = page.getByRole("region", { name: "Theme radar" });
  const heating = radar.getByRole("button", { name: /Heating.*Batteries and storage/ });
  await expect(heating).toBeVisible();
  await expect(heating).toContainText("Cell plants need parts Indian suppliers already make");
  await expect(radar.getByRole("button", { name: /New.*Solid-state batteries/ })).toBeVisible();
  await expect(radar.getByRole("button", { name: /Cooling.*Payments/ })).toBeVisible();

  // The Form D filing sits in its own group, never among announced rounds.
  await page.locator("details.fd-filed summary").click();
  await expect(page.locator(".fd-filed")).toContainText("Brightloop Health");

  // India pull sort puts High first.
  await expect(page.locator(".fd-sort select")).toHaveValue("india");

  // Reload keeps the region; the toggle goes back to India.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Funding: United States" })).toBeVisible();
  await page.getByRole("button", { name: "Show India rounds" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Funding" })).toBeVisible();
  await expect(page).not.toHaveURL(/region=us/);
});

test("funding v2: by sub-sector, a sector panel grouped by sub-sector, and the changes strip", async ({ page }) => {
  await openFunding(page, true);
  const strip = page.locator("details.fd-changes");
  await expect(strip).toContainText("Changed this month");
  await expect(strip).toContainText("Solid-state batteries");
  await expect(strip).toContainText("waiting for an admin");

  await page.getByRole("group", { name: "Show sectors" }).getByRole("button", { name: "By sub-sector" }).click();
  await expect(page.getByRole("group", { name: "Show sectors" }).getByRole("button", { name: "By sub-sector" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Batteries and storage" }).first()).toBeVisible();

  await page.getByRole("group", { name: "Show sectors" }).getByRole("button", { name: "By sector" }).click();
  await page.getByRole("button", { name: /^Energy and power/ }).first().click();
  const panel = page.getByRole("region", { name: /Energy and power/ });
  await expect(panel).toContainText("Batteries and storage");
  await expect(panel).toContainText("Ampvale Energy");
});

test("funding v2 on a phone: no sideways page scroll, 40px controls", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openFunding(page, true);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  // The wide rounds table scrolls inside its box, never the page (US and India).
  expect(await overflow()).toBeLessThanOrEqual(0);
  const toggle = await page.getByRole("button", { name: "Show India rounds" }).boundingBox();
  expect(toggle?.height ?? 0).toBeGreaterThanOrEqual(40);
  await page.getByRole("button", { name: "Show India rounds" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Funding" })).toBeVisible();
  expect(await overflow()).toBeLessThanOrEqual(0);
});

// Screenshots for review (SCREENS=1 npx playwright test funding.spec): India, US, by sub-sector, an open sector panel
// and the radar, at desktop width, at 390px and in dark mode. Saved in thesis/ (git-ignored).
test.describe("funding v2 screenshots", () => {
  test.skip(!process.env.SCREENS, "only with SCREENS=1");
  const dir = "thesis/funding-v2-screens";
  for (const [label, size, scheme] of [
    ["desktop", { width: 1440, height: 900 }, "light"],
    ["phone-390", { width: 390, height: 844 }, "light"],
    ["desktop-dark", { width: 1440, height: 900 }, "dark"],
    ["phone-390-dark", { width: 390, height: 844 }, "dark"],
  ] as const) {
    test(`screens ${label}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await page.setViewportSize(size);
      await openFunding(page);
      await page.screenshot({ path: `${dir}/${label}-1-india.png`, fullPage: true });
      await page.getByRole("button", { name: "Show US rounds" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Funding: United States" })).toBeVisible();
      await page.screenshot({ path: `${dir}/${label}-2-us.png`, fullPage: true });
      await page.getByRole("region", { name: "Theme radar" }).screenshot({ path: `${dir}/${label}-3-radar.png` });
      await page.getByRole("group", { name: "Show sectors" }).getByRole("button", { name: "By sub-sector" }).click();
      await page.locator(".fd-subt").first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${dir}/${label}-4-by-sub-sector.png`, fullPage: true });
      await page.getByRole("group", { name: "Show sectors" }).getByRole("button", { name: "By sector" }).click();
      await page.getByRole("button", { name: /^Energy and power/ }).first().click();
      const panel = page.getByRole("region", { name: /Energy and power/ });
      await expect(panel).toBeVisible();
      await panel.screenshot({ path: `${dir}/${label}-5-sector-panel.png` });
      await page.locator("details.fd-changes").screenshot({ path: `${dir}/${label}-6-changes.png` });
    });
  }
});

test("funding: a round's brief opens on tap, and a secondary sale is left out", async ({ page }) => {
  await openFunding(page);
  const kpis = page.getByRole("region", { name: "Key figures" });
  await expect(kpis).not.toContainText("$100M"); // the $30M secondary is not counted (40 + 12 + 8 = $60M)
  await page.getByRole("button", { name: /Zentrix Robotics/ }).first().scrollIntoViewIfNeeded();
  const btn = page.locator(".fd-brief-btn", { hasText: "Zentrix Robotics" }).first();
  await expect(btn).toHaveAttribute("aria-expanded", "false");
  await btn.click();
  await expect(btn).toHaveAttribute("aria-expanded", "true");
  const brief = page.locator(".fd-brief").first();
  await expect(brief).toContainText("Revenue doubled to Rs 80 crore in FY26");
  await expect(brief).toContainText("Two new plants and a US sales team");
  await expect(brief.getByRole("link", { name: "Inc42" })).toHaveAttribute("href", "https://example.com/zentrix-article");
  await btn.click();
  await expect(page.locator(".fd-brief")).toHaveCount(0);
  await expect(page.getByText("Secondary sale, left out").first()).toBeVisible();
});

test("funding v3: a held round counts nowhere until someone says it looks right", async ({ page }) => {
  // The held round is two months back (the seed keeps last month's figures for the other tests).
  const m = new Date();
  m.setUTCDate(1);
  m.setUTCMonth(m.getUTCMonth() - 2);
  await page.goto(`/?view=funding&period=${m.toISOString().slice(0, 7)}`);
  const kpis = page.getByRole("region", { name: "Key figures" });
  await expect(kpis).toBeVisible();
  await expect(kpis).not.toContainText("$900M"); // held out
  const held = page.locator(".fd-held", { hasText: "Size does not fit the round" }).first();
  await held.scrollIntoViewIfNeeded();
  await expect(held).toBeVisible();
  const row = page.locator("tr", { has: held });
  await row.getByRole("button", { name: "Looks right" }).click();
  await expect(page.locator(".fd-held")).toHaveCount(0);
  await expect(kpis).toContainText("$900M");
});

test("funding v3: a stored v3 note shows its page in the tab, with its PDF", async ({ page }) => {
  // Last week, as the seed wrote it (ISO week of the day 7 days ago).
  const t = new Date(Date.now() - 7 * 86_400_000);
  t.setUTCHours(0, 0, 0, 0);
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7) + 3);
  const jan4 = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  const wk = 1 + Math.round(((t.getTime() - jan4.getTime()) / 86_400_000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  await page.goto(`/?view=funding&period=${t.getUTCFullYear()}-W${String(wk).padStart(2, "0")}`);
  const note = page.getByRole("region", { name: "Weekly funding note" });
  await expect(note).toBeVisible();
  await expect(note.getByRole("heading", { level: 1 })).toContainText("Robots take the week");
  await expect(note.getByRole("link", { name: "Zentrix Robotics" }).first()).toHaveAttribute("href", "https://example.com/zentrixrobotics");
  await expect(note).toContainText("Size does not fit the round: $900M for a Seed");
  await expect(page.getByRole("link", { name: "Note (PDF)" })).toBeVisible();
});

test("funding v3.1: two spellings in one week are merged only after someone confirms", async ({ page }) => {
  const m = new Date();
  m.setUTCDate(1);
  m.setUTCMonth(m.getUTCMonth() - 3);
  await page.goto(`/?view=funding&period=${m.toISOString().slice(0, 7)}`);
  await expect(page.getByRole("region", { name: "Key figures" })).toBeVisible();
  const chipA = page.locator(".fd-held", { hasText: /Check: same as Velorant Gears?\?/ }).first();
  await chipA.scrollIntoViewIfNeeded();
  await expect(chipA).toBeVisible();
  await chipA.getByRole("button", { name: "Same company" }).click();
  await expect(page.locator(".fd-held", { hasText: /same as Velorant/ })).toHaveCount(0);

  const chipB = page.locator(".fd-held", { hasText: /Check: same as Quillar[ya] Foods\?/ }).first();
  await chipB.getByRole("button", { name: "Not the same" }).click();
  await expect(page.locator(".fd-held", { hasText: /same as Quillar/ })).toHaveCount(0);

  // Both choices are saved: after a reload neither pair is asked about again, and both Quillar rows stay counted.
  await page.reload();
  await expect(page.getByRole("region", { name: "Key figures" })).toBeVisible();
  await expect(page.locator(".fd-held", { hasText: /Check: same as/ })).toHaveCount(0);
  await expect(page.getByText("Quillary Foods").first()).toBeVisible();
  await expect(page.getByText("Quillara Foods").first()).toBeVisible();
});
