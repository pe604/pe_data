import { test as base } from "@playwright/test";

// Phones open on Today on the first load in a tab (mobile Phase 6). The list tests start where they always did, on
// the pipeline, as a reload would; today.spec.ts uses the plain test to check the landing itself.
export const test = base.extend({
  page: async ({ page }, run) => {
    await page.addInitScript(() => {
      try {
        window.sessionStorage.setItem("pe-landed", "1");
      } catch {
        // ignore
      }
    });
    await run(page);
  },
});
export { expect, type Page } from "@playwright/test";
