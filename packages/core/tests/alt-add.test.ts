import { expect, it } from "vite-plus/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { authority, openStore, bind, undoSession, mcpRegistry } from "../src/node.ts";
import type { LoroDoc } from "loro-crdt";
import { createPost, importTyping, replaceText } from "../src/model/text.ts";
import { addVersion, altViews, flip, propose, resolve } from "../src/model/alternatives.ts";
import { head } from "../src/model/read.ts";
import { restore, stashList } from "../src/model/stash.ts";

it("appends with attribution, preserves the showing slot and stash, rejects missing ids and undoes", async () => {
  const home = await mkdtemp(join(tmpdir(), "alt-add-"));
  try {
    const a = await authority(await openStore(home)),
      run = bind(a);
    await run("doc.create", { slug: "p" });
    await a.change("p", (d) => replaceText(d, "Original sentence."));
    await run("alt.propose", {
      doc: "p",
      at: { base: a.read("p").base, quote: "Original sentence." },
      versions: ["Second."],
      by: { kind: "human" },
    });
    const id = a.read("p").alts[0].id;
    await run("alt.flip", { doc: "p", alt: id, to: 1 });
    const before = a.read("p");
    expect(
      await run(
        "alt.add",
        { doc: "p", alt: id, text: "Third.", by: { kind: "agent", name: "tester" } },
        "add",
      ),
    ).toEqual({ alt: id, index: 2 });
    const after = a.read("p");
    expect(after.text).toBe(before.text);
    expect(after.alts[0]).toMatchObject({ active: 1, count: 3 });
    expect(after.alts[0].versions.slice(0, 2)).toEqual(before.alts[0].versions);
    expect(after.alts[0].versions[2]).toMatchObject({
      text: "Third.",
      by: { kind: "agent", name: "tester" },
      dim: [],
      at: expect.any(Number),
    });
    expect(await run("stash.list", { doc: "p" })).toEqual([]);
    const base = after.base;
    await expect(
      run("alt.add", { doc: "p", alt: "missing", text: "Lost.", by: { kind: "human" } }),
    ).rejects.toThrow("UnknownAlt");
    expect(a.read("p").base).toBe(base);
    await undoSession(a, "add");
    expect(a.read("p").alts).toEqual(before.alts);
    expect(a.read("p").text).toBe(before.text);
    const tool = mcpRegistry.find((t) => t.name === "alt_add");
    expect(
      tool?.parse({ doc: "p", alt: id, text: "MCP.", by: { kind: "agent", name: "mcp" } }),
    ).toMatchObject({ alt: id, text: "MCP." });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it("two devices append concurrently to the same alternative and converge without losing either version", async () => {
  const homes = await Promise.all([0, 1].map(() => mkdtemp(join(tmpdir(), "alt-add-device-"))));
  try {
    const [a, b] = await Promise.all(homes.map(async (h) => authority(await openStore(h))));
    const A = bind(a),
      B = bind(b);
    await A("doc.create", { slug: "p" });
    await a.change("p", (d) => replaceText(d, "Original."));
    await A("alt.propose", {
      doc: "p",
      at: { base: a.read("p").base, quote: "Original." },
      versions: ["Second."],
      by: { kind: "human" },
    });
    await b.receive("p", [a.get("p").export({ mode: "snapshot" })]);
    const id = a.read("p").alts[0].id;
    await Promise.all([
      A("alt.add", { doc: "p", alt: id, text: "From A.", by: { kind: "human" } }),
      B("alt.add", { doc: "p", alt: id, text: "From B.", by: { kind: "agent", name: "B" } }),
    ]);
    const fromA = a.get("p").export({ mode: "snapshot" }),
      fromB = b.get("p").export({ mode: "snapshot" });
    await a.receive("p", [fromB]);
    await b.receive("p", [fromA]);
    expect(a.read("p").alts).toEqual(b.read("p").alts);
    expect(a.read("p").alts[0]).toMatchObject({ active: 0, count: 4 });
    expect(
      a
        .read("p")
        .alts[0].versions.slice(0, 2)
        .map((v) => v.text),
    ).toEqual(["Original.", "Second."]);
    expect(
      a
        .read("p")
        .alts[0].versions.slice(2)
        .map((v) => v.text)
        .sort((a, b) => (a ?? "").localeCompare(b ?? "")),
    ).toEqual(["From A.", "From B."]);
    expect(a.read("p").text).toBe("Original.");
    expect(await A("stash.list", { doc: "p" })).toEqual([]);
    expect(await B("stash.list", { doc: "p" })).toEqual([]);
  } finally {
    await Promise.all(homes.map((h) => rm(h, { recursive: true, force: true })));
  }
});

const by = { kind: "human" } as const;
const appendedText = "Appended once.";

function stack() {
  const a = createPost("p", { kind: "post", meta: {}, text: "Lead. Original. Tail." });
  const { alt } = propose(a, { base: head(a), view: "full", quote: "Original." }, ["Second."], by);
  if (!alt) throw Error("Expected an alternative");
  return { a, alt };
}

function sync(from: LoroDoc, to: LoroDoc) {
  importTyping(to, from.export({ mode: "snapshot" }));
}

function crossBoundary(doc: LoroDoc) {
  const edit = doc.fork();
  const source = edit.getText("mdx").toString();
  replaceText(edit, source.slice(0, 5) + source.slice(8));
  sync(edit, doc);
}

function snapshot(doc: LoroDoc) {
  return {
    text: doc.getText("mdx").toString(),
    alts: altViews(doc),
    stash: stashList(doc),
  };
}

const operations = [
  { name: "flip", run: (d: LoroDoc, id: string) => flip(d, id, 1) },
  { name: "keep and stash", run: (d: LoroDoc, id: string) => resolve(d, id, "stash") },
  { name: "keep and ghost", run: (d: LoroDoc, id: string) => resolve(d, id, "ghost") },
  {
    name: "absorb",
    run: (d: LoroDoc) =>
      propose(d, { base: head(d), view: "full", quote: "Original." }, ["Merged."], by),
  },
  { name: "dissolve", run: crossBoundary },
];

it.each(operations)("preserves an append concurrent with $name", ({ name, run }) => {
  const { a, alt } = stack();
  const b = a.fork();
  addVersion(a, alt, appendedText, by);
  run(b, alt);
  const beforeMerge = a.export({ mode: "snapshot" });
  sync(b, a);
  importTyping(b, beforeMerge);
  sync(a, b);
  sync(b, a);

  expect(snapshot(a)).toEqual(snapshot(b));
  const result = snapshot(a);
  const original = result.alts.find((item) => item.id === alt);
  const stashed = result.stash.filter((v) => v.text === appendedText);
  if (name === "flip") {
    expect(original?.versions.filter((v) => v.text === appendedText)).toHaveLength(1);
    expect(stashed).toEqual([]);
  } else {
    expect(original).toBeUndefined();
    expect(stashed).toHaveLength(1);
    expect(
      result.alts.flatMap((item) => item.versions).filter((v) => v.text === appendedText),
    ).toEqual([]);
    expect(result.text).not.toContain(appendedText);
  }
});

it.each(operations)("does not duplicate an append already known to $name", ({ name, run }) => {
  const { a, alt } = stack();
  const b = a.fork();
  addVersion(a, alt, appendedText, by);
  sync(a, b);
  run(b, alt);
  sync(b, a);
  sync(a, b);

  expect(snapshot(a)).toEqual(snapshot(b));
  const result = snapshot(a);
  const inText = result.text.split(appendedText).length - 1;
  const inVersions = result.alts
    .flatMap((item) => item.versions)
    .filter((v) => v.text === appendedText).length;
  const inStash = result.stash.filter((v) => v.text === appendedText).length;
  expect([inText, inVersions, inStash]).toEqual(
    name === "flip" ? [0, 1, 0] : name === "keep and ghost" ? [1, 0, 0] : [0, 0, 1],
  );
});

it("converges when two flippers have different knowledge of a third replica's append", () => {
  const { a, alt } = stack();
  const b = a.fork();
  const c = a.fork();
  addVersion(c, alt, appendedText, by);
  sync(c, a);
  flip(a, alt, 1);
  for (let i = 0; i < 20; i++) b.getMap("meta").set("budget", 100 + i);
  b.commit();
  flip(b, alt, 1);

  sync(b, c);
  sync(c, a);
  sync(a, b);
  sync(b, c);

  expect(snapshot(a)).toEqual(snapshot(b));
  expect(snapshot(a)).toEqual(snapshot(c));
  expect(altViews(a)[0].versions.filter((v) => v.text === appendedText)).toHaveLength(1);
  expect(stashList(a).filter((v) => v.text === appendedText)).toEqual([]);
});

it("keeps the appended slot identity when flipped, edited and flipped back", () => {
  const { a, alt } = stack();
  addVersion(a, alt, appendedText, by);
  flip(a, alt, 2);
  expect(altViews(a)[0]).toMatchObject({ active: 2, count: 3 });
  const edit = a.fork();
  replaceText(edit, edit.getText("mdx").toString().replace("Appended once.", "Appended again."));
  sync(edit, a);
  flip(a, alt, 0);
  expect(altViews(a)[0].versions.map((v) => v.text)).toEqual([
    "Original.",
    "Second.",
    "Appended again.",
  ]);
});

it("restores a recovered append from the stash exactly once", () => {
  const { a, alt } = stack();
  const b = a.fork();
  addVersion(a, alt, appendedText, by);
  resolve(b, alt);
  sync(b, a);
  sync(a, b);
  const entry = stashList(a).find((v) => v.text === appendedText);
  expect(entry).toBeDefined();
  const end = a.getText("mdx").length;
  restore(a, entry!.id, { base: head(a), view: "full", from: end, to: end });
  sync(a, b);
  expect(snapshot(b)).toEqual(snapshot(a));
  expect(a.getText("mdx").toString().split(appendedText)).toHaveLength(2);
  expect(stashList(a).filter((v) => v.text === appendedText)).toEqual([]);
});

it("keeps the stored shape of an alternative that has never had an append", () => {
  const { a, alt } = stack();
  const roots = Object.keys(a.getShallowValue()).sort();
  flip(a, alt, 1);
  altViews(a);
  expect(Object.keys(a.getShallowValue()).sort()).toEqual(roots);
  expect(Object.keys(a.getMap("alts").toJSON()[alt] as object).sort()).toEqual([
    "end",
    "start",
    "versions",
  ]);
});
