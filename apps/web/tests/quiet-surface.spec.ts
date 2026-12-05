import { expect } from "@playwright/test";
import { withStudio, openMore, closeMore, selectText, openComments } from "./harness.ts";
await withStudio("quiet-surface", async ({ origin, page: open, cli, json, evidence }) => {
  cli("new", "post", "quiet");
  const page = await open(1280);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${origin}/?doc=quiet`);
  const editor = page.locator(".cm-content"),
    line = page.locator(".writing-line");
  await expect(editor).toBeVisible();
  await page.keyboard.type("That is really very short.");
  await expect(page.getByRole("status")).toHaveText("Saved");
  await expect(line).toHaveCSS("opacity", "0");
  await expect(line).toHaveCSS("height", "46px");
  await page.mouse.move(100, 100);
  await expect(line).toHaveCSS("opacity", "1");
  await editor.focus();
  await page.keyboard.type(" A new line.");
  await expect(line).toHaveCSS("opacity", "0");
  await page.setViewportSize({ width: 1920, height: 800 });
  await page.mouse.move(4, 4);
  await expect(line).toHaveCSS("opacity", "1");
  await editor.focus();
  await page.keyboard.type(" Tiny.");
  await expect(line).toHaveCSS("opacity", "0");
  await page.setViewportSize({ width: 1280, height: 800 });
  await editor.press("F6");
  await expect(line.getByRole("link", { name: "All posts" })).toBeFocused();
  await expect(line).toHaveCSS("opacity", "1");
  evidence.pointerAndKeyboardWake = true;
  await openMore(page);
  await expect(page.getByRole("region", { name: "Post settings" })).toBeVisible();
  const budget = page.getByRole("spinbutton", { name: "Budget" });
  await expect(budget).toBeEnabled();
  await budget.fill("100");
  await expect.poll(() => json("cat", "quiet", "--json").text).toContain("budget: 100");
  await budget.press("ControlOrMeta+z");
  await expect.poll(() => json("cat", "quiet", "--json").text).toContain("budget: 1200");
  await closeMore(page);
  await line.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.locator(".cm-review-current")).toHaveCount(1);
  const first = await page.locator(".cm-review-current").textContent();
  const review = page.getByRole("toolbar", { name: "Review note" });
  const next = review.getByRole("button", { name: "Next", exact: true });
  await expect(next).toBeFocused();
  await next.press("Enter");
  await expect.poll(() => page.locator(".cm-review-current").textContent()).not.toBe(first);
  await line.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.locator(".cm-review-current")).toHaveCount(0);
  evidence.reviewWalksOneNote = true;
  await selectText(page, "That is really very short.");
  await page
    .getByRole("toolbar", { name: "Selection actions" })
    .getByRole("button", { name: "Comment", exact: true })
    .click();
  const sheet = page.getByRole("region", { name: "Comment sheet" });
  const comment = sheet.getByRole("textbox", { name: "Comment text" });
  await comment.fill("Can we make this clearer?");
  await comment.press("Enter");
  await expect(sheet).toContainText("Can we make this clearer?");
  const reply = sheet.getByRole("textbox", { name: "Reply", exact: true });
  await expect(reply).toBeFocused();
  await expect(line.getByRole("button", { name: /^Comments/ })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  for (const action of ["Review", "Share", "More"])
    await expect(line.getByRole("button", { name: action, exact: true })).toBeVisible();
  await expect(line.getByRole("textbox")).toHaveCount(0);
  await reply.fill("Yes, I will.");
  await sheet.getByRole("button", { name: "Send" }).click();
  await expect(sheet).toContainText("Yes, I will.");
  await expect(reply).toBeFocused();
  await reply.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(editor).toBeFocused();
  await expect(page.locator(".cm-thread-active")).toHaveCount(0);
  await openComments(page);
  await expect(reply).toBeFocused();
  await expect(page.locator(".cm-thread-active")).toHaveCount(1);
  await sheet.getByRole("button", { name: "Go to text" }).click();
  await expect(editor).toBeFocused();
  await expect
    .poll(() => page.evaluate(() => getSelection()?.toString()))
    .toBe("That is really very short.");
  await sheet.getByRole("button", { name: "Resolve", exact: true }).click();
  await expect.poll(() => json("thread", "list", "quiet")[0]?.state).toBe("resolved");
  await sheet.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.locator(".cm-thread-active")).toHaveCount(0);
  evidence.commentSheetOwnsReplyAndActions = true;
  await openMore(page);
  await page.locator(".zen-toggle").click();
  await editor.focus();
  await page.keyboard.type(" Quiet.");
  await expect(line).toHaveCSS("opacity", "0");
  await page.mouse.move(200, 100);
  await expect(line).toHaveCSS("opacity", "1");
  await page.keyboard.type(" Still.");
  await expect(line).toHaveCSS("opacity", "0");
  await page.mouse.move(220, 120);
  await line.getByRole("button", { name: "More", exact: true }).click();
  await expect(page.locator(".zen-toggle")).toHaveAttribute("aria-pressed", "true");
  await page.locator(".zen-toggle").click();
  await expect(page.locator(".zen-toggle")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("region", { name: "More", exact: true })).toBeHidden();
  evidence.zenPointerWakesAndLeaves = true;
  await selectText(page, "That is really very short.");
  await page
    .getByRole("toolbar", { name: "Selection actions" })
    .getByRole("button", { name: "Suggest", exact: true })
    .click();
  await expect(page.getByRole("alert")).toHaveCount(1);
  await editor.focus();
  await page.keyboard.type("X");
  await expect(line).toHaveCSS("opacity", "1");
  evidence.zenAndErrorPin = true;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(line).toHaveCSS("transition-duration", "0s");
  evidence.reducedMotion = true;

  cli("new", "post", "wrapped-review");
  await page.goto(`${origin}/?doc=wrapped-review`);
  await expect(editor).toBeVisible();
  const long =
    "The path climbs through the woods before it turns at the creek and opens into a meadow where people stop to watch the clouds drift across the ridge.";
  await page.keyboard.insertText(
    [
      `The trail really ends here. ${long}`,
      ...Array(30).fill("The trees grow beside the water."),
    ].join("\n\n"),
  );
  const currentMark = page.locator(".cm-review-current");
  const longMark = page.locator('.cm-lint[data-code="sentence.length"]');
  await expect(longMark).toHaveText(long);
  await page.keyboard.press("F6");
  await line.getByRole("button", { name: "Review", exact: true }).click();
  await expect(currentMark).toHaveText("really");
  const selectionBefore = await page.locator(".source-editor").getAttribute("data-selection");
  await expect(longMark).toHaveCSS("text-decoration-color", /0\.4/);
  await next.press("Enter");
  await expect(currentMark).toHaveText(long);
  await expect(currentMark).toHaveCSS("text-decoration-style", "wavy");
  await expect(review).toContainText("Long sentences");
  await expect(review).toContainText("1 of 1");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const mark = document.querySelector(".cm-review-current");
        const card = document.querySelector(".review-card")?.getBoundingClientRect();
        const column = document.querySelector(".cm-content")?.getBoundingClientRect();
        if (!mark || !card || !column) return false;
        const range = document.createRange();
        range.selectNodeContents(mark);
        const lines = [...range.getClientRects()];
        const first = lines[0];
        const last = lines.at(-1);
        if (!first || !last || first.top === last.top) return false;
        const left = Math.max(column.left, Math.min(first.left, column.right - card.width));
        return Math.abs(card.left - left) < 2 && Math.abs(card.top - last.bottom - 5) < 2;
      }),
    )
    .toBe(true);
  await expect(page.locator(".source-editor")).toHaveAttribute("data-selection", selectionBefore!);
  await review.getByRole("button", { name: "Previous", exact: true }).press("Enter");
  await expect(currentMark).toHaveText("really");
  await line.getByRole("button", { name: "Long sentences 1" }).click();
  await expect(currentMark).toHaveText(long);
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await expect(review).toBeHidden();
  await page.evaluate(() => scrollTo(0, 0));
  await expect(review).toBeVisible();
  await selectText(page, "The path");
  await expect(review).toBeHidden();
  await editor.press("ArrowRight");
  await expect(review).toBeVisible();
  await expect(editor).toBeFocused();
  await editor.press("Tab");
  await expect(review.getByRole("button", { name: "Dim it" })).toBeFocused();
  evidence.reviewFollowsWrappedNoteAndYieldsToSelection = true;

  const remote = await open();
  await remote.goto(`${origin}/?doc=wrapped-review`);
  const remoteText = remote.locator(".cm-content");
  await expect(remoteText).toContainText("The trail really ends here.");
  await remoteText.press("ControlOrMeta+End");
  await remote.keyboard.insertText("\n\nBirds call.");
  await expect(editor).toContainText("Birds call.");
  await expect(longMark).toHaveText(long);
  await expect(review.getByRole("button", { name: "Dim it" })).toBeFocused();
  await expect(currentMark).toHaveText(long);
  await remote.close();

  const done = line.getByRole("button", { name: "Done", exact: true });
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await expect(review).toBeHidden();
  await expect(done).toBeFocused();
  await page.evaluate(() => scrollTo(0, 0));
  await expect(review).toBeVisible();

  const dismiss = review.getByRole("button", { name: "Dismiss", exact: true });
  const count = await line.locator(".review-groups b").allTextContents();
  for (let i = 0; i < count.reduce((sum, n) => sum + Number(n), 0); i++)
    await dismiss.press("Enter");
  await expect(review).toBeHidden();
  await expect(done).toBeFocused();
  evidence.reviewPreservesFocusAndReturnsItToDone = true;
});
