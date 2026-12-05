import { expect, it } from "vite-plus/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { authority, openStore, bind, undoSession, mcpRegistry } from "../src/node.ts";
import { LoroList, LoroMap, type LoroDoc } from "loro-crdt";
import { z } from "zod";
import { createPost, importTyping, normalize, replaceText } from "../src/model/text.ts";
import {
  addVersion,
  alternatives,
  altViews,
  flip,
  propose,
  resolve,
} from "../src/model/alternatives.ts";
import { head } from "../src/model/read.ts";
import { removeStash, restore, stashList } from "../src/model/stash.ts";
import { anchors, authorSchema } from "../src/model/selection.ts";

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

function stack(versions = ["Second."]) {
  const a = createPost("p", { kind: "post", meta: {}, text: "Lead. Original. Tail." });
  const { alt } = propose(a, { base: head(a), view: "full", quote: "Original." }, versions, by);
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
  merge(a, b);
  const visible = copies(a);
  expect(visible.text + visible.versions + visible.stash).toBe(1);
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
  expectOneShowing(a, b);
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
  advance(b, 20);
  flip(b, alt, 1);

  sync(b, c);
  sync(c, a);
  sync(a, b);
  sync(b, c);

  expect(snapshot(a)).toEqual(snapshot(b));
  expect(snapshot(a)).toEqual(snapshot(c));
  expectOneShowing(a, b, c);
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

function advance(doc: LoroDoc, operations: number) {
  for (let i = 0; i < operations; i++) doc.getMap("meta").set("budget", 100 + i);
  doc.commit();
}

function merge(a: LoroDoc, b: LoroDoc) {
  const before = a.export({ mode: "snapshot" });
  sync(b, a);
  importTyping(b, before);
  sync(a, b);
  sync(b, a);
  expect(snapshot(a)).toEqual(snapshot(b));
  expectOneShowing(a, b);
}

function expectOneShowing(...docs: LoroDoc[]) {
  for (const doc of docs)
    for (const alt of alternatives(doc))
      expect(alt.versions.filter((version) => version.text === undefined)).toHaveLength(1);
}

function copies(doc: LoroDoc) {
  const text = doc.getText("mdx").toString().split(appendedText).length - 1;
  const versions = alternatives(doc)
    .flatMap((alt) => alt.versions)
    .filter((v) => v.text === appendedText).length;
  const stash = stashList(doc).filter((v) => v.text === appendedText).length;
  return { text, versions, stash };
}

const resolveRaces = (["stash", "ghost"] as const).flatMap((rest) =>
  (["flip", "resolve"] as const).map((later) => ({ rest, later })),
);

it.each(resolveRaces)(
  "flips away from a showing append against Keep $rest with $later winning",
  ({ rest, later }) => {
    const run = (appended: boolean) => {
      const { a, alt } = stack(appended ? undefined : ["Second.", appendedText]);
      if (appended) addVersion(a, alt, appendedText, by);
      flip(a, alt, 2);
      a.setPeerId(111);
      const b = a.fork();
      b.setPeerId(222);
      if (later === "flip") advance(a, 1);
      else advance(b, 100);
      flip(a, alt, 0);
      resolve(b, alt, rest);
      merge(a, b);
      return a;
    };

    const doc = run(true);
    if (later === "flip") {
      expect(alternatives(doc)).toHaveLength(1);
      expect(copies(doc).versions).toBe(1);
    } else {
      const base = run(false);
      expect(alternatives(doc)).toEqual([]);
      expect(copies(doc)).toEqual({ text: 0, versions: 0, stash: 1 });
      expect(snapshot(doc).text).toBe(snapshot(base).text);
      expect(stashList(doc).map((v) => v.text)).toEqual(stashList(base).map((v) => v.text));
    }
  },
);

it.each(["flip", "resolve"] as const)(
  "flips to an append against Keep with stash with %s winning",
  (later) => {
    const { a, alt } = stack();
    addVersion(a, alt, appendedText, by);
    const b = a.fork();
    advance(later === "flip" ? a : b, 100);
    flip(a, alt, 2);
    resolve(b, alt, "stash");
    merge(a, b);
    if (later === "flip") expect(altViews(a)[0]).toMatchObject({ active: 2 });
    else expect(alternatives(a)).toEqual([]);
    const visible = copies(a);
    expect(visible.versions + visible.stash + visible.text).toBeGreaterThanOrEqual(1);
  },
);

it.each(["append", "base"] as const)(
  "flips to an append against flipping to a base version with %s winning",
  (later) => {
    const { a, alt } = stack();
    addVersion(a, alt, appendedText, by);
    const b = a.fork();
    advance(later === "append" ? a : b, 100);
    flip(a, alt, 2);
    flip(b, alt, 1);
    merge(a, b);
    expect(altViews(a)[0]).toMatchObject({ active: later === "append" ? 2 : 1 });
    const visible = copies(a);
    expect(visible.versions + visible.text).toBeGreaterThanOrEqual(1);
  },
);

it.each(["restore", "remove"] as const)(
  "does not resurrect an orphan that one replica decides to %s",
  (operation) => {
    const { a, alt } = stack();
    const b = a.fork();
    addVersion(a, alt, appendedText, by);
    resolve(b, alt);
    const added = a.export({ mode: "snapshot" });
    sync(b, a);
    advance(b, 100);
    importTyping(b, added);

    const entry = stashList(a).find((v) => v.text === appendedText);
    expect(entry).toBeDefined();
    expect(stashList(b).find((v) => v.text === appendedText)?.id).toBe(entry!.id);
    if (operation === "restore") {
      const end = a.getText("mdx").length;
      restore(a, entry!.id, { base: head(a), view: "full", from: end, to: end });
    } else {
      expect(removeStash(a, entry!.id)).toEqual({ item: entry!.id, removed: true });
    }
    const edit = b.fork();
    replaceText(edit, "New prefix. " + edit.getText("mdx").toString());
    sync(edit, b);
    merge(a, b);
    expect(copies(a)).toEqual({ text: operation === "restore" ? 1 : 0, versions: 0, stash: 0 });
  },
);

async function storedPost(runTest: (a: Awaited<ReturnType<typeof authority>>) => Promise<void>) {
  const home = await mkdtemp(join(tmpdir(), "alt-append-undo-"));
  try {
    const a = await authority(await openStore(home));
    await bind(a)("doc.create", { slug: "p" });
    await a.change("p", (d) => replaceText(d, "Original."));
    await runTest(a);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

const proposal = (base: string) => ({
  doc: "p",
  at: { base, view: "full", quote: "Original." },
  versions: ["Second."],
  by,
});

it("refuses undo of an append folded by another session and keeps both flips valid", () =>
  storedPost(async (a) => {
    const run = bind(a);
    await run("alt.propose", proposal(a.read("p").base), "propose");
    const alt = a.read("p").alts[0].id;
    await run("alt.add", { doc: "p", alt, text: appendedText, by }, "add");
    await run("alt.flip", { doc: "p", alt, to: 2 }, "other");
    await expect(undoSession(a, "add")).rejects.toThrow("DetachedTarget");
    expect(alternatives(a.get("p"))[0].versions.filter((v) => v.text === undefined)).toHaveLength(
      1,
    );
    await run("alt.flip", { doc: "p", alt, to: 0 }, "other");
    expect(a.read("p").text).toBe("Original.");
    expect(alternatives(a.get("p"))[0].versions.filter((v) => v.text === undefined)).toHaveLength(
      1,
    );
    await run("alt.flip", { doc: "p", alt, to: 2 }, "other");
    expect(a.read("p").text).toBe(appendedText);
    expect(alternatives(a.get("p"))[0].versions.filter((v) => v.text === undefined)).toHaveLength(
      1,
    );
  }));

it("shows an orphan in the stash immediately after another session undoes the proposal", () =>
  storedPost(async (a) => {
    const run = bind(a);
    await run("alt.propose", proposal(a.read("p").base), "propose");
    const alt = a.read("p").alts[0].id;
    await run("alt.add", { doc: "p", alt, text: appendedText, by }, "add");
    await undoSession(a, "propose");
    expect(a.read("p").alts).toEqual([]);
    expect(await run("stash.list", { doc: "p" })).toMatchObject([{ text: appendedText }]);
  }));

const legacyVersion = z.object({
  text: z.string().optional(),
  dim: z.array(z.tuple([z.number(), z.number()])).default([]),
  by: authorSchema,
  at: z.number(),
});
const legacyAlt = z.object({
  start: z.array(z.number()),
  end: z.array(z.number()),
  versions: z.array(legacyVersion),
});

it("presents one stored showing slot to the legacy schema after folding an append", () => {
  const { a, alt } = stack();
  addVersion(a, alt, appendedText, by);
  flip(a, alt, 2);
  const entry = legacyAlt.parse(a.getMap("alts").toJSON()[alt]);
  expect(entry.versions.map((v) => v.text)).toEqual(["Original.", "Second.", undefined]);
});

it("keeps the legacy JSON through propose, flip and Keep without appends", () => {
  const { a, alt } = stack();
  const raw = a.getMap("alts").toJSON()[alt];
  const original = legacyAlt.parse(raw);
  expect(raw).toEqual({
    ...anchors(a, 6, 15),
    versions: [
      { by, at: expect.any(Number), dim: [] },
      { by, at: expect.any(Number), dim: [], text: "Second." },
    ],
  });
  expect(a.getShallowValue()).not.toHaveProperty("stash");
  flip(a, alt, 1);
  expect(legacyAlt.parse(a.getMap("alts").toJSON()[alt])).toEqual({
    ...anchors(a, 6, 13),
    versions: [
      { ...original.versions[0], text: "Original." },
      { by, at: original.versions[1].at, dim: [] },
    ],
  });
  expect(Object.values(a.getMap("altParked").toJSON())).toEqual([
    { alt, version: { ...original.versions[0], text: "Original." } },
  ]);
  resolve(a, alt, "stash");
  expect(a.getMap("alts").toJSON()).toEqual({});
  expect(a.getMap("altParked").toJSON()).toEqual({});
  expect(a.getMovableList("stash").toJSON()).toEqual([
    { ...original.versions[0], text: "Original.", id: expect.any(String), reason: "alt" },
  ]);
  expect(a.getShallowValue()).not.toHaveProperty("altAppends");
  expect(a.getShallowValue()).not.toHaveProperty("altAppendsUsed");
});

it("reads empty alternatives and stash without creating roots", () => {
  const doc = createPost("p");
  const roots = doc.getShallowValue();
  expect(altViews(doc)).toEqual([]);
  expect(stashList(doc)).toEqual([]);
  expect(doc.getShallowValue()).toEqual(roots);
});

it("stashes a folded append once when a broken alternative is repaired", () => {
  const { a, alt } = stack();
  addVersion(a, alt, appendedText, by);
  addVersion(a, alt, "Unfolded.", by);
  flip(a, alt, 1);
  addVersion(a, alt, "Later.", by);
  const entry = a.getMap("alts").get(alt);
  if (!(entry instanceof LoroMap)) throw Error("Expected a stored alternative");
  const versions = entry.get("versions");
  if (!(versions instanceof LoroList)) throw Error("Expected stored versions");
  versions.push({ dim: [], by, at: 0 });
  a.commit();
  normalize(a);
  expect(alternatives(a)).toEqual([]);
  expect(
    stashList(a)
      .map((item) => item.text)
      .sort(),
  ).toEqual(["Later.", "Original.", appendedText, "Unfolded."].sort());
});

it("rejects an append to a post without alternatives without creating a root", () => {
  const a = createPost("p", { kind: "post", meta: {}, text: "Lead." });
  expect(() => addVersion(a, "missing", "Lost.", by)).toThrow("UnknownAlt");
  expect(Object.keys(a.getShallowValue())).not.toContain("alts");
});
