import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { AREA } from "../src/sim/simulator";
import { fitProjection } from "../src/ui/projection";

test("worker feed builds tracks and raises the scripted CPA alert", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?seed=7");
  await expect(page.getByText("Synthetic feed")).toBeVisible();
  // Real Web Worker: reports counter climbs.
  await expect(page.getByTestId("reports")).not.toHaveText("0");
  const clock = page.getByLabel("Simulation time");
  const start = await clock.textContent();
  await page.getByRole("radio", { name: "60×" }).click();
  // Time must actually move: at 60× one real second is a simulated minute.
  await expect(clock).not.toHaveText(start!, { timeout: 5_000 });
  const alerts = page.getByRole("list", { name: "Active alerts" });
  await expect(alerts.getByText(/CORAL MERIDIAN \/ NORTHERN TALLY: CPA/)).toBeVisible({ timeout: 15_000 });
  expect(errors).toEqual([]);
});

test("pause freezes the simulation clock", async ({ page }) => {
  await page.goto("/");
  const clock = page.getByLabel("Simulation time");
  const first = await clock.textContent();
  await expect(clock).not.toHaveText(first!, { timeout: 5_000 }); // running
  await page.getByRole("button", { name: "Pause" }).click();
  await page.waitForTimeout(300); // let an in-flight snapshot land
  const t = await clock.textContent();
  await page.waitForTimeout(1500);
  await expect(clock).toHaveText(t!);
});

test("selecting a vessel from the table, deselecting, then picking it on the map", async ({ page }) => {
  await page.goto("/");
  const row = page.getByRole("button", { name: "CORAL MERIDIAN", exact: true });
  await row.click();
  await expect(page.getByTestId("detail")).toContainText("366100001");
  await page.getByRole("button", { name: "Pause" }).click();
  // Read the paused position, then deselect.
  const pos = await page.getByTestId("detail").getByText(/°N/).textContent();
  await row.click();
  await expect(page.getByTestId("detail")).toHaveCount(0);

  // Project that position with the same projection the canvas uses and click there.
  const [, lat, lon] = pos!.match(/([\d.]+)°N ([\d.]+)°W/)!;
  const canvas = page.getByTestId("map");
  const box = (await canvas.boundingBox())!;
  const [x, y] = fitProjection(AREA, box.width, box.height).toPx({ lat: Number(lat), lon: -Number(lon) });
  await canvas.click({ position: { x, y } });
  await expect(page.getByTestId("detail")).toContainText("366100001");
  await expect(row).toHaveAttribute("aria-pressed", "true");
});

test("no horizontal scroll and no serious axe violations", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("reports")).not.toHaveText("0");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
});
