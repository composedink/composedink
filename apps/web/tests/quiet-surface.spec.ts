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
  await line.getByRole("button", { name: "Next", exact: false }).press("Enter");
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
  await page.mouse.move(200, 100);
  await expect(line).toHaveCSS("opacity", "0");
  await editor.press("ControlOrMeta+Shift+Period");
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
});
