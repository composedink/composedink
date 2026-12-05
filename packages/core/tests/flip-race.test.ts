import { expect, it } from "vite-plus/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LoroDoc } from "loro-crdt";
import { authority, bind, openStore, undoSession } from "../src/node.ts";
import {
  addVersion,
  alternatives,
  altViews,
  flip,
  propose,
  resolve,
} from "../src/model/alternatives.ts";
import { head } from "../src/model/read.ts";
import { stashList } from "../src/model/stash.ts";
import { createPost, importTyping, replaceText } from "../src/model/text.ts";

const by = { kind: "human" } as const;

function stack(versions = ["Second.", "Third."]) {
  const a = createPost("p", { kind: "post", meta: {}, text: "Lead. Original. Tail." });
  const { alt } = propose(a, { base: head(a), view: "full", quote: "Original." }, versions, by);
  if (!alt) throw Error("Expected an alternative");
  return { a, alt };
}

function sync(from: LoroDoc, to: LoroDoc) {
  importTyping(to, from.export({ mode: "snapshot" }));
}

function snapshot(doc: LoroDoc) {
  return { text: doc.getText("mdx").toString(), alts: altViews(doc), stash: stashList(doc) };
}

function merge(a: LoroDoc, b: LoroDoc) {
  const before = a.export({ mode: "snapshot" });
  sync(b, a);
  importTyping(b, before);
  sync(a, b);
  sync(b, a);
  expect(snapshot(a)).toEqual(snapshot(b));
  for (const alt of alternatives(a))
    expect(alt.versions.filter((version) => version.text === undefined)).toHaveLength(1);
}

/** Later writes win a map key, so the replica that advances furthest wins the alternative. */
function advance(doc: LoroDoc, operations: number) {
  for (let i = 0; i < operations; i++) doc.getMap("meta").set("budget", 100 + i);
  doc.commit();
}

function fork(a: LoroDoc, winner: "a" | "b") {
  a.setPeerId(111);
  const b = a.fork();
  b.setPeerId(222);
  advance(winner === "a" ? a : b, 100);
  return b;
}

function copies(doc: LoroDoc, text: string) {
  const result = snapshot(doc);
  return {
    text: result.text.split(text).length - 1,
    versions: result.alts.flatMap((alt) => alt.versions).filter((v) => v.text === text).length,
    stash: result.stash.filter((v) => v.text === text).length,
  };
}

const edit = (doc: LoroDoc, from: string, to: string) => {
  const typing = doc.fork();
  replaceText(typing, typing.getText("mdx").toString().replace(from, to));
  sync(typing, doc);
};

const races = (["stash", "ghost"] as const).flatMap((rest) =>
  (["flip", "keep"] as const).map((winner) => ({ rest, winner })),
);

it.each(races)(
  "keeps the text a flip moved away from when Keep ($rest) races it and $winner wins",
  ({ rest, winner }) => {
    const { a, alt } = stack();
    const b = fork(a, winner === "flip" ? "a" : "b");
    flip(a, alt, 1);
    resolve(b, alt, rest);
    merge(a, b);

    const original = copies(a, "Original.");
    if (winner === "flip") {
      expect(alternatives(a)).toHaveLength(1);
      expect(original).toEqual({ text: 0, versions: 1, stash: 0 });
    } else {
      expect(alternatives(a)).toEqual([]);
      expect(original).toEqual({ text: 0, versions: 0, stash: 1 });
    }
    expect(a.getText("mdx").toString()).toContain("Second.");
  },
);

it("keeps a typed revision of the showing text when its flip loses to Keep", () => {
  const { a, alt } = stack();
  const b = fork(a, "b");
  edit(a, "Original.", "Original, revised.");
  flip(a, alt, 1);
  resolve(b, alt, "stash");
  merge(a, b);

  expect(alternatives(a)).toEqual([]);
  expect(copies(a, "Original, revised.")).toEqual({ text: 0, versions: 0, stash: 1 });
});

it("keeps every version when several unsynced flips lose to Keep", () => {
  const { a, alt } = stack();
  const b = fork(a, "b");
  flip(a, alt, 1);
  flip(a, alt, 2);
  flip(a, alt, 0);
  flip(a, alt, 2);
  resolve(b, alt, "stash");
  merge(a, b);

  expect(alternatives(a)).toEqual([]);
  expect(a.getText("mdx").toString()).toBe("Lead. Third. Tail.");
  expect(copies(a, "Original.").stash).toBe(1);
  expect(copies(a, "Second.").stash).toBeGreaterThanOrEqual(1);
});

it("leaves nothing behind in the stash when a flip returns to the text Keep kept", () => {
  const { a, alt } = stack();
  const b = fork(a, "b");
  flip(a, alt, 1);
  flip(a, alt, 0);
  resolve(b, alt, "stash");
  merge(a, b);

  expect(a.getText("mdx").toString()).toBe("Lead. Original. Tail.");
  expect(copies(a, "Original.")).toEqual({ text: 1, versions: 0, stash: 0 });
});

it("stashes each version once when Keep follows flips on the same device", () => {
  const { a, alt } = stack();
  flip(a, alt, 1);
  flip(a, alt, 2);
  flip(a, alt, 1);
  const b = a.fork();
  resolve(a, alt, "stash");
  merge(a, b);

  expect(a.getText("mdx").toString()).toBe("Lead. Second. Tail.");
  expect(
    stashList(a)
      .map((v) => v.text)
      .sort(),
  ).toEqual(["Original.", "Third."]);
});

it("keeps the same versions through repeated flips", () => {
  const { a, alt } = stack();
  for (const to of [1, 2, 0, 2, 1, 0] as const) {
    flip(a, alt, to);
    const view = altViews(a)[0];
    expect(view.active).toBe(to);
    expect(view.versions.map((v) => v.text)).toEqual(["Original.", "Second.", "Third."]);
  }
  expect(stashList(a)).toEqual([]);
});

it("does not add a version when two devices flip away from the same text", () => {
  const { a, alt } = stack();
  const b = fork(a, "a");
  flip(a, alt, 1);
  flip(b, alt, 2);
  merge(a, b);

  expect(altViews(a)[0].versions.map((v) => v.text)).toEqual(["Original.", "Second.", "Third."]);
});

it.each(["a", "b"] as const)(
  "keeps a typed revision when its flip races another flip and device %s wins",
  (winner) => {
    const { a, alt } = stack();
    const b = fork(a, winner);
    edit(b, "Original.", "Original, revised.");
    flip(a, alt, 1);
    flip(b, alt, 2);
    merge(a, b);

    const revised = copies(a, "Original, revised.");
    expect(revised.versions + revised.text).toBe(1);
    resolve(a, alt, "stash");
    expect(copies(a, "Original, revised.").stash).toBe(1 - revised.text);
  },
);

it("keeps a version added by another device when a flip races Keep", () => {
  const { a, alt } = stack();
  const b = fork(a, "b");
  const c = a.fork();
  addVersion(c, alt, "Added.", by);
  sync(c, a);
  flip(a, alt, 3);
  flip(a, alt, 0);
  resolve(b, alt, "stash");
  merge(a, b);

  expect(alternatives(a)).toEqual([]);
  const added = copies(a, "Added.");
  expect(added.text + added.stash).toBe(1);
});

async function storedPost(runTest: (a: Awaited<ReturnType<typeof authority>>) => Promise<void>) {
  const home = await mkdtemp(join(tmpdir(), "flip-race-"));
  try {
    const a = await authority(await openStore(home));
    await bind(a)("doc.create", { slug: "p" });
    await a.change("p", (d) => replaceText(d, "Original."));
    await runTest(a);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

it("undoes a flip back to the state before it and leaves no copy behind", () =>
  storedPost(async (a) => {
    const run = bind(a);
    await run("alt.propose", {
      doc: "p",
      at: { base: a.read("p").base, view: "full", quote: "Original." },
      versions: ["Second.", "Third."],
      by,
    });
    const alt = a.read("p").alts[0].id;
    await run("alt.flip", { doc: "p", alt, to: 1 }, "first");
    const once = a.read("p");
    await run("alt.flip", { doc: "p", alt, to: 2 }, "second");
    await undoSession(a, "second");
    expect(a.read("p").text).toBe("Second.");
    expect(a.read("p").alts).toEqual(once.alts);
    expect(await run("stash.list", { doc: "p" })).toEqual([]);
    await run("alt.resolve", { doc: "p", alt, rest: "stash" });
    expect(
      ((await run("stash.list", { doc: "p" })) as { text: string }[]).map((v) => v.text).sort(),
    ).toEqual(["Original.", "Third."]);
  }));

it("undoes a flip to an added version and offers the version again", () =>
  storedPost(async (a) => {
    const run = bind(a);
    await run("alt.propose", {
      doc: "p",
      at: { base: a.read("p").base, view: "full", quote: "Original." },
      versions: ["Second."],
      by,
    });
    const alt = a.read("p").alts[0].id;
    await run("alt.add", { doc: "p", alt, text: "Added.", by });
    const added = a.read("p");
    await run("alt.flip", { doc: "p", alt, to: 2 }, "flip");
    await undoSession(a, "flip");
    expect(a.read("p").text).toBe("Original.");
    expect(a.read("p").alts).toEqual(added.alts);
  }));

it("refuses to undo an added version once it is showing", () =>
  storedPost(async (a) => {
    const run = bind(a);
    await run("alt.propose", {
      doc: "p",
      at: { base: a.read("p").base, view: "full", quote: "Original." },
      versions: ["Second."],
      by,
    });
    const alt = a.read("p").alts[0].id;
    await run("alt.add", { doc: "p", alt, text: "Added.", by }, "add");
    await run("alt.flip", { doc: "p", alt, to: 2 }, "other");
    await expect(undoSession(a, "add")).rejects.toThrow("DetachedTarget");
    expect(a.read("p").text).toBe("Added.");
  }));

it("keeps a version one device showed and left when a second flips twice and a third keeps", () => {
  const { a, alt } = stack();
  a.setPeerId(111);
  const b = a.fork();
  b.setPeerId(222);
  const d = a.fork();
  d.setPeerId(333);
  flip(b, alt, 1);
  sync(b, d);
  flip(b, alt, 0);
  advance(a, 100);
  flip(a, alt, 2);
  sync(b, a);
  flip(a, alt, 0);
  advance(d, 300);
  resolve(d, alt, "stash");
  merge(a, d);

  expect(alternatives(a)).toEqual([]);
  const second = copies(a, "Second.");
  expect(second.text + second.stash).toBeGreaterThanOrEqual(1);
});

it("keeps the version an undone flip put away when another device kept it showing", () =>
  storedPost(async (a) => {
    const run = bind(a);
    await run("alt.propose", {
      doc: "p",
      at: { base: a.read("p").base, view: "full", quote: "Original." },
      versions: ["Second."],
      by,
    });
    const alt = a.read("p").alts[0].id;
    await run("alt.flip", { doc: "p", alt, to: 1 }, "flip");
    const d = a.get("p").fork();
    await undoSession(a, "flip");
    expect(a.read("p").text).toBe("Original.");
    advance(d, 100);
    resolve(d, alt, "stash");
    sync(a.get("p"), d);

    expect(alternatives(d)).toEqual([]);
    expect(d.getText("mdx").toString()).toBe("Original.");
    expect(copies(d, "Second.").stash).toBe(1);
    await run("alt.resolve", { doc: "p", alt, rest: "stash" });
    expect(await run("stash.list", { doc: "p" })).toMatchObject([{ text: "Second." }]);
  }));

const peer = (doc: LoroDoc, id: number) => {
  const replica = doc.fork();
  replica.setPeerId(id);
  return replica;
};

it("keeps an added version when the entry that wins names a record another device released", () => {
  const { a: base, alt } = stack();
  base.setPeerId(1);
  const w = peer(base, 4);
  addVersion(base, alt, "Added.", by);
  const x = peer(base, 2);
  const z = peer(base, 3);
  flip(z, alt, 3);
  flip(z, alt, 0);
  advance(x, 50);
  flip(x, alt, 1);
  sync(z, x);
  flip(x, alt, 2);
  advance(w, 500);
  resolve(w, alt, "stash");
  merge(x, w);

  const added = copies(x, "Added.");
  expect(added.text + added.stash).toBeGreaterThanOrEqual(1);
});

it("keeps a typed revision when the entry that wins names a record another device released", () => {
  const { a: base, alt } = stack();
  base.setPeerId(1);
  const w = peer(base, 4);
  const x = peer(base, 2);
  replaceText(x, x.getText("mdx").toString().replace("Original.", "Original, revised."));
  flip(x, alt, 1);
  const z = peer(x, 3);
  flip(z, alt, 0);
  flip(z, alt, 2);
  advance(x, 50);
  flip(x, alt, 2);
  sync(z, x);
  flip(x, alt, 1);
  advance(w, 500);
  resolve(w, alt, "stash");
  merge(x, w);

  const revised = copies(x, "Original, revised.");
  expect(revised.text + revised.stash).toBeGreaterThanOrEqual(1);
});

it("keeps a parked copy when repair removes an alternative whose version lost its text", () => {
  const { a, alt } = stack();
  flip(a, alt, 1);
  const b = a.fork();
  const raw = a.getMap("alts").toJSON()[alt] as { versions: Record<string, unknown>[] };
  const { text: _text, ...broken } = raw.versions[0];
  a.getMap("alts").set(alt, { ...raw, versions: [broken, ...raw.versions.slice(1)] });
  a.commit();
  merge(a, b);

  expect(alternatives(b)).toEqual([]);
  expect(b.getText("mdx").toString()).toBe("Lead. Second. Tail.");
  expect(copies(b, "Original.").stash).toBe(1);
});
