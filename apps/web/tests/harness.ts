import { chromium, type Browser, type Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createServer } from "node:net";
/** Plan 18 specs: a temporary home, a headless studio on free ports, and a chromium browser. */
export const root = resolve(import.meta.dirname, "../../..");
const entry = join(root, "apps/cli/src/main.ts");
async function port() {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const address = s.address();
  if (!address || typeof address === "string") throw Error("No address");
  await new Promise<void>((r) => s.close(() => r()));
  return address.port;
}
export interface Studio {
  home: string;
  origin: string;
  browser: Browser;
  cli: (...args: string[]) => string;
  json: (...args: string[]) => any;
  page: (width?: number) => Promise<Page>;
  shot: (page: Page, name: string) => Promise<void>;
  evidence: Record<string, unknown>;
}
export async function withStudio(name: string, run: (s: Studio) => Promise<void>) {
  const home = await mkdtemp(join(tmpdir(), `composed-${name}-`));
  const env = {
    ...process.env,
    COMPOSED_HOME: home,
    COMPOSED_PORT: String(await port()),
    COMPOSED_ARTIFACT_PORT: String(await port()),
  };
  const cli = (...args: string[]) =>
    execFileSync(process.execPath, ["--experimental-strip-types", entry, ...args], {
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  const child = spawn(
    process.execPath,
    ["--experimental-strip-types", entry, "studio", "--headless"],
    { env, detached: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout.on("data", (b) => (output += String(b)));
  child.stderr.on("data", (b) => (output += String(b)));
  const browser = await chromium.launch({ channel: "chromium" });
  const results = join(root, "test-results");
  await mkdir(results, { recursive: true });
  const evidence: Record<string, unknown> = {};
  const errors: string[] = [];
  try {
    await expect.poll(() => output, { timeout: 30000 }).toContain('"ready":true');
    await run({
      home,
      origin: `http://127.0.0.1:${env.COMPOSED_PORT}`,
      browser,
      cli,
      json: (...args) => JSON.parse(cli(...args)),
      evidence,
      async page(width = 1250) {
        const page = await browser.newPage({ viewport: { width, height: 870 } });
        // Vite's HMR socket closes in middleware mode; every other page error fails the spec.
        page.on("pageerror", (e) => {
          if (!/WebSocket closed without opened/.test(String(e))) errors.push(String(e));
        });
        return page;
      },
      async shot(page, label) {
        await page.screenshot({ path: join(results, `plan-18-${label}.png`), fullPage: true });
      },
    });
    expect(errors).toEqual([]);
    await writeFile(join(results, `plan-18-${name}.json`), JSON.stringify(evidence, null, 2));
    console.log(name, evidence);
  } finally {
    await browser.close();
    if (child.pid) process.kill(-child.pid, "SIGTERM");
    await new Promise<void>((r) => child.once("exit", () => r()));
    await writeFile(join(results, `plan-18-${name}-studio.log`), output);
    await rm(home, { recursive: true, force: true });
  }
}

/** More is keyboard reachable even while a selection or alternative owns the line. */
export async function openMore(page: Page) {
  if (await page.getByRole("region", { name: "More", exact: true }).isVisible()) return;
  const editor = page.locator(".cm-content");
  await editor.focus();
  await editor.press("Escape");
  await editor.press("Escape");
  await page.keyboard.press("F6");
  await page.getByRole("button", { name: "More", exact: true }).click();
}
export async function closeMore(page: Page) {
  const sheet = page.getByRole("region", { name: "More", exact: true });
  if (await sheet.isVisible())
    await sheet.getByRole("button", { name: "Done", exact: true }).click();
}

export async function selectText(page: Page, quote: string) {
  await page.locator(".cm-content").evaluate((editor, quote) => {
    editor.focus();
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    const nodes: Node[] = [];
    let text = "";
    while (walker.nextNode()) {
      nodes.push(walker.currentNode);
      text += walker.currentNode.textContent ?? "";
    }
    const start = text.indexOf(quote);
    if (start < 0) throw Error(`Text not rendered: ${quote}`);
    const range = document.createRange();
    let offset = 0;
    for (const node of nodes) {
      const end = offset + (node.textContent?.length ?? 0);
      if (start >= offset && start < end) range.setStart(node, start - offset);
      if (start + quote.length > offset && start + quote.length <= end) {
        range.setEnd(node, start + quote.length - offset);
        break;
      }
      offset = end;
    }
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }, quote);
  await expect(page.getByRole("toolbar", { name: "Selection actions" })).toBeVisible();
}

export async function openComments(page: Page) {
  const sheet = page.getByRole("region", { name: "Comment sheet" });
  if (await sheet.isVisible()) return;
  await closeMore(page);
  const editor = page.locator(".cm-content");
  await editor.focus();
  await editor.press("Escape");
  await editor.press("Escape");
  await page.keyboard.press("F6");
  await page
    .locator(".writing-line")
    .getByRole("button", { name: /^Comments/ })
    .click();
}
export async function showThread(page: Page, id: string) {
  await openComments(page);
  const sheet = page.getByRole("region", { name: "Comment sheet" });
  const nav = sheet.getByRole("navigation", { name: "Comment navigation" });
  const count = (await nav.count())
    ? Number((await nav.locator("span").textContent())?.split("of")[1])
    : 1;
  for (let i = 0; i < count; i++) {
    if (await sheet.locator(`.thread[data-thread="${id}"]`).count()) return;
    await nav.getByRole("button", { name: "Next comment" }).click();
  }
  throw Error(`Comment not available in this filter: ${id}`);
}
