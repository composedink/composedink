import { expect, it } from "vite-plus/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { authority, openStore, bind, undoSession, mcpRegistry } from "../src/node.ts";
import { replaceText } from "../src/model/text.ts";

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

it("two devices append concurrently to the same list and converge without losing either version", async () => {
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
