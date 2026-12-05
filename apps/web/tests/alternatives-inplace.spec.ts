import { expect } from "@playwright/test";
import { openMore, withStudio } from "./harness.ts";

await withStudio(
  "alternatives-inplace",
  async ({ origin, page: open, cli, json, shot, evidence }) => {
    cli("new", "post", "flip");
    const page = await open(1280);
    await page.setViewportSize({ width: 1280, height: 800 });
    let acceptAppend: (() => void) | undefined;
    await page.routeWebSocket(/\?token=/, (socket) => {
      const studio = socket.connectToServer();
      socket.onMessage((message) => {
        if (JSON.parse(String(message)).name === "alt.add" && !acceptAppend)
          acceptAppend = () => studio.send(message);
        else studio.send(message);
      });
    });
    await page.goto(`${origin}/?doc=flip`);
    const editor = page.locator(".cm-content");
    await expect(editor.locator(".cm-settings-fold")).toHaveCount(1);
    await page.keyboard.insertText(
      "Intro sentence stays put. The homepage is a Nokia 3310. A closing line follows it.",
    );
    await expect(page.getByRole("status")).toHaveText("Saved");
    const read = json("cat", "flip", "--json");
    cli(
      "alt",
      "propose",
      "flip",
      "--base",
      read.base,
      "--quote",
      "The homepage is a Nokia 3310.",
      "--version",
      "Meet the homepage: a Nokia 3310.",
      "--version",
      "Our homepage behaves like a Nokia 3310.",
    );
    await expect(page.locator(".cm-alt-bracket")).toHaveCount(2);
    const slider = page.locator(".alt-slider");
    const selectAlt = async () => {
      await openMore(page);
      await page
        .getByRole("region", { name: "Alternatives" })
        .getByRole("button", { name: "Next", exact: true })
        .click();
      await expect(slider).toBeVisible();
    };
    await selectAlt();
    await expect(slider.getByRole("option")).toHaveCount(3);
    await expect(slider.getByRole("option", { selected: true })).toHaveAccessibleName(
      "The homepage is a Nokia 3310.",
    );
    const liveRow = await slider.getByRole("option", { selected: true }).boundingBox();
    const point = { x: liveRow!.x + 20, y: liveRow!.y + liveRow!.height / 2 };
    expect(
      await page.evaluate(
        ({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".cm-content"),
        point,
      ),
    ).toBe(true);
    await page.mouse.click(point.x, point.y);
    await expect(editor).toBeFocused();
    evidence.currentPassageReceivesClicks = true;
    const before = await slider.boundingBox();
    await editor.press("Alt+ArrowDown");
    await expect(editor).toContainText("Meet the homepage: a Nokia 3310.");
    await expect(slider.locator(".slider-position")).toHaveText("2 / 3");
    expect((await slider.boundingBox())!.y).toBeLessThan(before!.y - 20);
    await expect(page.locator(".cm-alt-bracket.changed")).toHaveCount(2);
    await shot(page, "slider-flip");
    evidence.flipMovesPanelAndText = true;

    await editor.press("Tab");
    const slot = slider.getByRole("textbox", { name: "Write another version" });
    await expect(slot).toBeFocused();
    const glass = (await slider.boundingBox())!;
    const ring = await slot.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const reach = Math.max(0, parseFloat(getComputedStyle(element).outlineOffset) + 2);
      return { left: box.left - reach, right: box.right + reach, bottom: box.bottom + reach };
    });
    expect(ring.left).toBeGreaterThanOrEqual(glass.x);
    expect(ring.right).toBeLessThanOrEqual(glass.x + glass.width);
    expect(ring.bottom).toBeLessThanOrEqual(glass.y + glass.height);
    evidence.slotFocusStaysInsideGlass = true;
    await slot.fill("A fourth version of our homepage.");
    await slot.press("Enter");
    await expect.poll(() => !!acceptAppend).toBe(true);
    const inFlight = await slot.evaluate((element: HTMLInputElement) => element.readOnly);
    await page.keyboard.type("X");
    const submitted = await slot.inputValue();
    acceptAppend?.();
    await expect(slider.getByRole("option")).toHaveCount(4);
    await expect(editor).toContainText("Meet the homepage: a Nokia 3310.");
    await expect.poll(() => json("stash", "list", "flip").length).toBe(0);
    evidence.tabReturnAppendsWithoutSwitching = true;
    await slider
      .getByRole("option", { name: "A fourth version of our homepage.", exact: true })
      .click();
    await expect(editor).toContainText("A fourth version of our homepage.");
    await editor.focus();
    await editor.press("ControlOrMeta+Enter");
    await expect(slider).toBeHidden();
    await expect.poll(() => json("stash", "list", "flip").length).toBe(3);
    evidence.keepStashesOthers = true;

    const long =
      "A sentence that deliberately stretches across the text column with enough words to wrap several times at narrow widths while the current document text stays sharp and all the other versions occupy only a single row.";
    await editor.press("ControlOrMeta+End");
    await page.keyboard.insertText(
      `\n\n${long}\n\n${"A later paragraph for scrolling.\n\n".repeat(30)}`,
    );
    await expect(page.getByRole("status")).toHaveText("Saved");
    const next = json("cat", "flip", "--json");
    cli(
      "alt",
      "propose",
      "flip",
      "--base",
      next.base,
      "--quote",
      long,
      "--version",
      "Short sentence.",
      "--version",
      long + " Extra words without a new sentence boundary",
    );
    await selectAlt();
    const gap = slider.locator(".slider-current");
    const wide = (await gap.boundingBox())!.height;
    await page.setViewportSize({ width: 480, height: 800 });
    await expect.poll(async () => (await gap.boundingBox())?.height ?? 0).toBeGreaterThan(wide);
    const sharp = await page.evaluate(() => {
      const gap = document.querySelector(".slider-current")!.getBoundingClientRect();
      const upper = document.querySelector(".slider-before")!.getBoundingClientRect();
      const lower = document.querySelector(".slider-after")!.getBoundingClientRect();
      return { above: upper.bottom <= gap.top + 0.5, below: lower.top >= gap.bottom - 0.5 };
    });
    expect(sharp).toEqual({ above: true, below: true });
    await shot(page, "slider-wrapped");
    evidence.wrappedGapAndResize = true;

    const remote = await open(480);
    await remote.goto(`${origin}/?doc=flip`);
    const remoteEditor = remote.locator(".cm-content");
    await expect(remoteEditor).toContainText(long);
    await remoteEditor.evaluate((editor) => {
      editor.focus();
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.textContent?.startsWith("A sentence that")) continue;
        const range = document.createRange();
        range.setStart(node, 2);
        range.collapse(true);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        return;
      }
      throw Error("No live sentence text");
    });
    const position = json("cat", "flip", "--json").text.indexOf(long) + 2;
    await expect(remote.locator(".source-editor")).toHaveAttribute(
      "data-selection",
      `${position}-${position}`,
    );
    await remote.keyboard.insertText("REMOTE ");
    const changed = long.slice(0, 2) + "REMOTE " + long.slice(2);
    await expect(editor).toContainText(changed);
    await expect(slider).toBeVisible();
    await expect(slider.getByRole("option", { selected: true })).toHaveAccessibleName(changed);
    const offset = async () =>
      page.evaluate(() => {
        const start = document.querySelector(".cm-alt-bracket.start")!;
        const text = start.nextSibling;
        if (!text) throw Error("No text after the range start");
        const range = document.createRange();
        range.selectNodeContents(text);
        const rect = range.getClientRects()[0];
        const gap = document.querySelector(".slider-current")!.getBoundingClientRect();
        return { offset: gap.top - rect.top, height: gap.height };
      });
    const stationary = await offset();
    await page.evaluate(() => window.scrollBy(0, 100));
    await expect
      .poll(async () => Math.abs((await offset()).offset - stationary.offset))
      .toBeLessThan(1);
    expect((await offset()).height).toBeGreaterThan(40);
    evidence.remoteAndScroll = true;
    await remote.close();
    const locked = json("cat", "flip", "--json");
    const owner = locked.alts[0].id;
    cli(
      "alt",
      "propose",
      "flip",
      "--base",
      locked.base,
      "--quote",
      "A later paragraph for scrolling.",
      "--nth",
      "0",
      "--version",
      "A later note.",
    );
    await expect(page.locator(".cm-alt-bracket.start")).toHaveCount(2);
    await editor.focus();
    await editor.press("Tab");
    const ownedSlot = slider.getByRole("textbox", { name: "Write another version" });
    await ownedSlot.fill("This draft belongs to the first stack.");
    const other = await page.locator(".cm-alt-bracket.start").nth(1).boundingBox();
    await page.mouse.move(other!.x + 6, other!.y + 12);
    await expect(slider).toHaveAttribute("data-alt", owner);
    await expect(ownedSlot).toBeFocused();
    await expect(ownedSlot).toHaveValue("This draft belongs to the first stack.");
    const currentRow = await slider.getByRole("option", { selected: true }).boundingBox();
    await page.mouse.click(currentRow!.x + 16, currentRow!.y + currentRow!.height / 2);
    await expect(ownedSlot).toBeHidden();
    await expect(editor).toBeFocused();
    await editor.press("ArrowRight");
    const beforeTyping = json("cat", "flip", "--json").text as string;
    await page.keyboard.type("X");
    await expect
      .poll(() => (json("cat", "flip", "--json").text as string).replace("X", ""))
      .toBe(beforeTyping);
    expect(json("cat", "flip", "--json").text).not.toBe(beforeTyping);
    await editor.press("ControlOrMeta+z");
    await expect.poll(() => json("cat", "flip", "--json").text).toBe(beforeTyping);
    await editor.press("ArrowRight");
    await editor.press("Tab");
    await expect(ownedSlot).toHaveValue("This draft belongs to the first stack.");
    await expect(ownedSlot).toBeFocused();
    await ownedSlot.press("Escape");
    await editor.press("ArrowRight");
    await expect(slider).toHaveAttribute("data-alt", owner);
    evidence.latestCaretOwnsSlider = true;
    evidence.authoringStaysWithItsStack = true;
    await page.setViewportSize({ width: 1280, height: 800 });
    await editor.focus();
    await editor.press("ControlOrMeta+Shift+Enter");
    await expect.poll(() => json("cat", "flip", "--json").dim.length).toBeGreaterThan(0);
    evidence.ghostShortcut = true;

    await expect(page.locator(".cm-alt-bracket.start")).toHaveCount(1);
    await selectAlt();
    // A caret key exits CodeMirror’s temporary Escape-then-Tab focus mode.
    await editor.press("ArrowRight");
    await editor.press("Tab");
    await expect(ownedSlot).toBeFocused();
    await expect(ownedSlot).toHaveValue("");
    await ownedSlot.fill("Draft for the soon-to-be-resolved range.");
    const remaining = json("cat", "flip", "--json").alts[0].id;
    cli("alt", "resolve", "flip", remaining);
    await expect(slider).toBeHidden();
    await expect(editor).toBeFocused();
    const newest = json("cat", "flip", "--json");
    cli(
      "alt",
      "propose",
      "flip",
      "--base",
      newest.base,
      "--quote",
      "A later paragraph for scrolling.",
      "--nth",
      "0",
      "--version",
      "A fresh stack.",
    );
    await expect(page.locator(".cm-alt-bracket.start")).toHaveCount(1);
    await selectAlt();
    await editor.press("ArrowRight");
    await editor.press("Tab");
    await expect(ownedSlot).toBeFocused();
    await expect(ownedSlot).toHaveValue("");
    evidence.remoteKeepReleasesAuthoring = true;
    expect({ inFlight, submitted }).toEqual({
      inFlight: true,
      submitted: "A fourth version of our homepage.",
    });
  },
);
