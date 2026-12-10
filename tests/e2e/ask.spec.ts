import { expect, test } from "@playwright/test";

// Ask (SPEC §18.5) without a model: E2E runs with no AI key, so asking shows the "not set up" message. The made-up
// thread seeded in auth.setup.ts shows in the list with its answer and "Looked at".

test("ask: the panel, no AI key, the seeded thread, its company chip, Escape", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Ask" });
  await expect(panel).toBeVisible();
  // Empty panel: the starter questions
  await expect(panel.getByRole("button", { name: "Which deals got P1 from the AI view, and has the team looked at them?" })).toBeVisible();

  // No AI key: the fixed message
  await panel.getByLabel("Your question").fill("Which pipeline deals have waited longest without a call?");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByRole("alert")).toHaveText("Ask is not set up yet. Add an OPENROUTER_API_KEY to enable it.");

  // The seeded thread, with its answer and what it looked at
  await panel.getByRole("button", { name: "Which grid deals are in the pipeline?" }).click();
  await expect(panel.locator(".ask-a")).toContainText("Voltaris Grid Systems is in the pipeline at P1");
  await expect(panel.locator(".ask-looked")).toContainText("Looked at");
  await expect(panel.locator(".ask-looked")).toContainText("Companies");

  // Its company chip opens the company file
  await panel.getByRole("button", { name: "Voltaris Grid Systems" }).click();
  await expect(page.locator(".drawer.open .dh-name")).toHaveText("Voltaris Grid Systems");
  await page.keyboard.press("Escape");

  // Escape closes the panel
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
});

test("ask: the route checks the session's origin and the question's length", async ({ page, baseURL }) => {
  await page.goto("/");
  const origin = new URL(baseURL ?? "http://127.0.0.1:3100").origin;
  const post = (data: unknown, headers: Record<string, string> = { Origin: origin }) =>
    page.request.post("/api/ask", { data: JSON.stringify(data), headers: { "Content-Type": "application/json", ...headers } });
  expect((await post({ question: "Hello?" }, {})).status()).toBe(403);
  const long = await post({ question: "x".repeat(2001) });
  expect(long.status()).toBe(400);
  expect(((await long.json()) as { error: string }).error).toBe("Keep the question under 2,000 characters.");
  const ok = await post({ question: "Hello?" });
  expect(ok.headers()["content-type"]).toContain("text/event-stream");
  expect(await ok.text()).toContain("Ask is not set up yet.");
  // A thread that is not this person's is refused
  expect((await post({ question: "Hello?", threadId: "not-a-thread" })).status()).toBe(400);
});

test("ask: at 390 px wide nothing scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Ask" });
  await panel.getByRole("button", { name: "Which grid deals are in the pipeline?" }).click();
  await expect(panel.locator(".ask-a")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const inner = await panel.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(inner).toBeLessThanOrEqual(0);
  const box = await panel.boundingBox();
  expect(box?.width).toBeLessThanOrEqual(390);
});
