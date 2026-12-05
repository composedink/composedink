import { openMore, selectText } from "./harness.ts";
import { chromium, expect } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createServer } from "node:net";
const root = resolve(import.meta.dirname, "../../..");
const home = await mkdtemp(join(tmpdir(), "composed-alternatives-"));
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
function cli(...args: string[]) {
  return execFileSync(process.execPath, ["--experimental-strip-types", entry, ...args], {
    env,
    encoding: "utf8",
  });
}
cli("new", "post", "editor");
cli("component", "create", "test/block", "--kind", "block");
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
  await page.goto(`http://127.0.0.1:${env.COMPOSED_PORT}/?doc=editor`);
  page.on("pageerror", (e) => console.log("PAGEERROR", e));
  const editor = page.locator(".cm-content");
  await editor.fill("First sentence. Another sentence.");
  await expect(page.getByRole("status")).toHaveText("Saved");
  await editor.press("ControlOrMeta+a");
  await editor.press("ArrowLeft");
  await editor.press("ControlOrMeta+a");
  await editor.press("ControlOrMeta+.");
  await expect(page.locator(".cm-dim")).toHaveCount(1);
  // Mod-Shift-. toggles zen and leaves dim alone; Mod-. stays with dim.
  const zen = page.locator(".zen-toggle");
  await editor.press("ControlOrMeta+Shift+Period");
  await expect(zen).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".cm-dim")).toHaveCount(1);
  await editor.press("ControlOrMeta+Shift+Period");
  await expect(zen).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".cm-dim")).toHaveCount(1);
  expect(JSON.parse(cli("cat", "editor", "--json")).dim).toHaveLength(1);
  await openMore(page);
  await page.getByRole("button", { name: "Undo operation", exact: true }).click();
  await expect(page.locator(".cm-dim")).toHaveCount(0);
  await editor.press("ControlOrMeta+a");
  await editor.press("ControlOrMeta+.");
  const base = JSON.parse(cli("cat", "editor", "--json")).base;
  cli(
    "alt",
    "propose",
    "editor",
    "--base",
    base,
    "--quote",
    "First sentence.",
    "--version",
    "Agent sentence.",
  );
  // Plan 18: the aside counts alternatives; the widget above the range flips them in place.
  await expect(page.getByTestId("alt-count")).toHaveText("1 alternative in this post");
  await openMore(page);
  await page
    .getByRole("region", { name: "Alternatives" })
    .getByRole("button", { name: "Next" })
    .click();
  const widget = page.locator(".alt-slider");
  await expect(widget.locator(".slider-position")).toHaveText("1 / 2");
  await editor.focus();
  await editor.press("Alt+ArrowDown");
  await expect(editor)
    .toContainText("Agent sentence.")
    .catch(async (e) => {
      console.log(await page.locator("body").innerText());
      throw e;
    });
  await editor.focus();
  await editor.press("Alt+ArrowUp");
  expect(JSON.parse(cli("cat", "editor", "--json")).dim.length).toBeGreaterThan(0);
  await editor.press("ControlOrMeta+a");
  await editor.press("ArrowLeft");
  await editor.press("ControlOrMeta+Shift+Enter");
  await expect(page.getByTestId("alt-count")).toHaveCount(0);
  await expect(editor)
    .toContainText("First sentence.Agent sentence.")
    .catch(async (e) => {
      console.log(await page.locator("body").innerText());
      throw e;
    });
  await openMore(page);
  await page.getByRole("button", { name: "Undo operation", exact: true }).click();
  await expect(page.getByTestId("alt-count")).toHaveText("1 alternative in this post");
  await openMore(page);
  await page
    .getByRole("region", { name: "Alternatives" })
    .getByRole("button", { name: "Next" })
    .click();
  await editor.focus();
  await editor.press("ControlOrMeta+Shift+Enter");
  await expect(page.getByTestId("alt-count")).toHaveCount(0);
  await openMore(page);
  await selectText(page, JSON.parse(cli("cat", "editor", "--json")).text);
  await page.getByRole("button", { name: "Stash selection", exact: true }).click();
  await expect(editor).toHaveText("");
  await expect(page.locator(".stash-item")).toHaveCount(1);
  await openMore(page);
  await page.getByRole("button", { name: "Undo operation", exact: true }).click();
  await expect(editor)
    .toContainText("First sentence.Agent sentence.")
    .catch(async (e) => {
      console.log(await page.locator("body").innerText());
      throw e;
    });
  await expect(page.locator(".stash-item")).toHaveCount(0);
  // Focus is on Undo operation: click back into the text before selecting it (plan 18 enables
  // Stash selection only with a selection).
  await editor.focus();
  await openMore(page);
  await selectText(page, JSON.parse(cli("cat", "editor", "--json")).text);
  await page.getByRole("button", { name: "Stash selection", exact: true }).click();
  await expect(page.locator(".stash-item")).toHaveCount(1);
  await page.locator(".stash-item").getByRole("button", { name: "Insert", exact: true }).click();
  await expect(editor)
    .toContainText("First sentence.Agent sentence.")
    .catch(async (e) => {
      console.log(await page.locator("body").innerText());
      throw e;
    });
  await openMore(page);
  await page.getByRole("button", { name: "Undo operation", exact: true }).click();
  await expect(page.locator(".stash-item")).toHaveCount(1);
  await page.locator(".stash-item").getByRole("button", { name: "Insert", exact: true }).click();
  await expect(page.locator(".stash-item")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".cm-dim")).not.toHaveCount(0);
  const to = join(home, "export");
  const exported = JSON.parse(cli("preview", "editor", "--to", to));
  const clean = await readFile(join(to, "editor/index.mdx"), "utf8");
  expect(exported.lock.view).toBe("clean");
  expect(clean).not.toContain("First sentence.");
  const full = JSON.parse(cli("preview", "editor", "--to", to, "--include-dim"));
  expect(full.lock.view).toBe("full");
  expect(await readFile(join(to, "editor/index.mdx"), "utf8")).toContain(
    "First sentence.Agent sentence.",
  );
  const crossingBase = JSON.parse(cli("cat", "editor", "--json")).base;
  cli(
    "alt",
    "propose",
    "editor",
    "--base",
    crossingBase,
    "--quote",
    "First sentence.",
    "--version",
    "Crossing replacement.",
  );
  await expect(page.getByTestId("alt-count")).toHaveText("1 alternative in this post");
  await openMore(page);
  await page
    .getByRole("region", { name: "Alternatives" })
    .getByRole("button", { name: "Next" })
    .click();
  await editor.focus();
  await editor.press("Alt+ArrowDown");
  await expect(editor).toContainText("Crossing replacement.");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText("Typed across boundary.");
  await expect(page.getByRole("status")).toHaveText("Saved");
  await expect(page.getByTestId("alt-count")).toHaveCount(0);
  expect(JSON.parse(cli("stash", "list", "editor"))).toMatchObject([
    { text: "First sentence.", dim: [[0, 15]] },
  ]);
  await page.reload();
  await expect(editor).toHaveText("Typed across boundary.");
  await page.screenshot({ path: join(root, "test-results/plan-05-dim.png") });
  await writeFile(
    join(root, "test-results/plan-05-dim.json"),
    JSON.stringify({
      dim: true,
      flip: true,
      ghost: true,
      cut: true,
      restore: true,
      undo: true,
      reload: true,
    }),
  );
  console.log("Dim, flip, ghost, stash, restore, undo and reload PASS");
} finally {
  await browser.close();
  if (child.pid) process.kill(-child.pid, "SIGTERM");
  await new Promise<void>((r) => child.once("exit", () => r()));
  await writeFile(join(root, "test-results/plan-05-dim-studio.log"), output);
  await rm(home, { recursive: true, force: true });
}
