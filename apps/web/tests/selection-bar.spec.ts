import { expect } from "@playwright/test";
import { selectText, withStudio } from "./harness.ts";
await withStudio("selection-bar", async ({ origin, page: open, cli, json, evidence }) => {
  cli("new", "post", "selection");
  const page = await open();
  await page.goto(`${origin}/?doc=selection`);
  const editor = page.locator(".cm-content");
  await expect(editor).toBeVisible();
  await editor.fill("A short sentence.\n\nSecond paragraph.");
  await selectText(page, "A short sentence.");
  const bar = page.getByRole("toolbar", { name: "Selection actions" });
  await expect(bar).toBeVisible();
  const selectedLine = editor.locator(".cm-line").filter({ hasText: "A short sentence." });
  await expect
    .poll(async () => {
      const bounds = await bar.boundingBox();
      const line = await selectedLine.boundingBox();
      return bounds && line ? bounds.y - (line.y + line.height) : Number.NEGATIVE_INFINITY;
    })
    .toBeGreaterThanOrEqual(-5);
  await editor.press("Tab");
  await expect(bar.getByRole("button", { name: "Write an alternative" })).toBeFocused();
  await page.keyboard.press("Enter");
  const draft = bar.getByRole("textbox", { name: "Alternative text" });
  await draft.fill("A clearer sentence.");
  const remote = await open();
  await remote.goto(`${origin}/?doc=selection`);
  const remoteEditor = remote.locator(".cm-content");
  await expect(remoteEditor).toContainText("A short sentence.");
  await remoteEditor.evaluate((content) => {
    const paragraph = [...content.querySelectorAll(".cm-line")].find(
      (line) => line.textContent === "Second paragraph.",
    );
    if (!paragraph?.firstChild) throw Error("Expected the second paragraph");
    content.focus();
    getSelection()?.collapse(paragraph.firstChild, 0);
  });
  await expect(remote.locator(".source-editor")).toHaveAttribute("data-selection", "19-19");
  await remote.keyboard.insertText("Remote ");
  await expect(editor).toContainText("Remote Second paragraph.");
  await expect(draft).toHaveValue("A clearer sentence.");
  await expect(draft).toBeFocused();
  evidence.remoteEditRetainsFocusedDraft = true;
  await remote.close();
  await draft.press("Enter");
  await expect.poll(() => json("cat", "selection", "--json").alts[0]?.count).toBe(2);
  expect(json("cat", "selection", "--json").text).toBe(
    "A short sentence.\n\nRemote Second paragraph.",
  );
  await editor.focus();
  await editor.press("ControlOrMeta+Enter");
  await selectText(page, "A short sentence.");
  await bar.getByRole("button", { name: "Dim", exact: true }).click();
  await expect(editor.locator(".cm-dim")).toContainText("A short sentence.");
  await bar.getByRole("button", { name: "Comment", exact: true }).click();
  await page.getByRole("textbox", { name: "Comment text" }).fill("Does this work?");
  await page.getByRole("button", { name: "Post comment", exact: true }).click();
  await expect.poll(() => json("thread", "list", "selection").length).toBe(1);
  await bar.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByRole("form", { name: "Feedback questions" })).toBeVisible();
  evidence.actionsAtSelection = true;
  evidence.keyboardAuthoring = true;
  evidence.dimAndComment = true;
});
