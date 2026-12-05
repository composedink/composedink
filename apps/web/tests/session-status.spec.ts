import { openMore } from "./harness.ts";
import { chromium, expect } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createServer } from "node:net";
const root = resolve(import.meta.dirname, "../../..");
const home = await mkdtemp(join(tmpdir(), "composed-session-status-"));
async function port() {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const address = s.address();
  if (!address || typeof address === "string") throw Error("No address");
  await new Promise<void>((r) => s.close(() => r()));
  return address.port;
}
const env = {
  ...process.env,
  COMPOSED_HOME: home,
  COMPOSED_PORT: String(await port()),
  COMPOSED_ARTIFACT_PORT: String(await port()),
};
const entry = join(root, "apps/cli/src/main.ts");
execFileSync(process.execPath, ["--experimental-strip-types", entry, "new", "post", "p"], { env });
const child = spawn(
  process.execPath,
  ["--experimental-strip-types", entry, "studio", "--headless"],
  { env, detached: true, stdio: ["ignore", "pipe", "pipe"] },
);
let output = "";
child.stdout.on("data", (b) => (output += String(b)));
child.stderr.on("data", (b) => (output += String(b)));
const browser = await chromium.launch({ channel: "chromium" });
try {
  await expect.poll(() => output, { timeout: 30000 }).toContain('"ready":true');
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.error("PAGE", e));
  await page.goto(`http://127.0.0.1:${env.COMPOSED_PORT}/?doc=p`);
  await expect(page.getByRole("status")).toHaveText("Saved", { timeout: 30000 });
  // Plan 18: signed out appears once, in the header; Sign in opens the command for this device.
  const session = page.getByTestId("session");
  await expect(session).toHaveCount(1);
  await expect(session).toContainText("Not signed in · Sign in");
  await expect(page.locator("footer.writing-line").getByTestId("session")).toHaveCount(0);
  // A home that never signed in has no server to name: pair it from a signed-in device.
  await openMore(page);
  await session.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("dialog", { name: "Sign in" })).toContainText(
    "composed devices pair",
  );
  await page.keyboard.press("Escape");
  // The session remains available under More while zen keeps the page quiet.
  await openMore(page);
  await page.getByRole("button", { name: "Zen" }).click();
  await expect(page.locator(".zen-toggle")).toHaveAttribute("aria-pressed", "true");
  await openMore(page);
  await expect(session).toBeVisible();
  await openMore(page);
  await page.getByRole("button", { name: "Zen" }).click();
  // After logout or revocation session.json keeps the server, and the command names it.
  await writeFile(join(home, "session.json"), JSON.stringify({ server: "https://example.test" }));
  await page.reload();
  await openMore(page);
  await page.getByTestId("session").getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("dialog", { name: "Sign in" })).toContainText(
    "composed login https://example.test",
  );
  await mkdir(join(root, "test-results"), { recursive: true });
  await page.screenshot({ path: join(root, "test-results/plan-16-session-status.png") });
  console.log(
    "Session status: signed out with the fix, visible in zen, names the stored server PASS",
  );
} finally {
  await browser.close();
  if (child.pid) process.kill(-child.pid, "SIGTERM");
  await new Promise<void>((r) => child.once("exit", () => r()));
  await writeFile(join(root, "test-results/plan-16-session-status-studio.log"), output);
  await rm(home, { recursive: true, force: true });
}
