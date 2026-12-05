import { insertSnippet } from "./marks.ts";
import { proposalVersion } from "./proposal.ts";
import { LoroList, LoroMap, type LoroDoc } from "loro-crdt";
import { z } from "zod";
import { anchors, interval, select, type Author, selectionSchema } from "./selection.ts";
import {
  appendedVersions,
  discardAppend,
  stash,
  stashAppend,
  snippet,
  versionSchema,
  writeAppend,
  type Version,
} from "./stash.ts";
export const altSchema = z.object({
  start: z.array(z.number()),
  end: z.array(z.number()),
  versions: z.array(versionSchema),
  showingAppend: z.string().optional(),
});
export function readAlternative(
  id: string,
  value: unknown,
  appends: ReturnType<typeof appendedVersions>,
) {
  const entry = altSchema.parse(value instanceof LoroMap ? value.toJSON() : value);
  const own = appends.filter((v) => v.alt === id);
  const versions: Version[] = [
    ...entry.versions,
    ...own.map(({ id, version }) => {
      if (id !== entry.showingAppend) return version;
      const { text: _text, ...slot } = version;
      return slot;
    }),
  ];
  return {
    id,
    start: entry.start,
    end: entry.end,
    baseCount: entry.versions.length,
    appends: own,
    versions,
  };
}

export function alternatives(doc: LoroDoc) {
  const appends = appendedVersions(doc);
  return doc
    .getMap("alts")
    .entries()
    .map(([id, value]) => readAlternative(id, value, appends));
}

export function stashAlternative(doc: LoroDoc, alt: ReturnType<typeof readAlternative>) {
  for (const v of alt.versions.slice(0, alt.baseCount)) stash(doc, v, "alt");
  for (const [i, append] of alt.appends.entries())
    stashAppend(doc, append.id, append.order, alt.versions[alt.baseCount + i]);
  doc.getMap("alts").delete(alt.id);
}
export function altViews(doc: LoroDoc) {
  return alternatives(doc).map((a) => ({
    id: a.id,
    ...interval(doc, a),
    active: a.versions.findIndex((v) => v.text === undefined),
    count: a.versions.length,
    versions: a.versions.map((v) => ({
      ...v,
      ...(v.text === undefined ? snippet(doc, interval(doc, a).from, interval(doc, a).to) : {}),
    })),
  }));
}
function write(
  doc: LoroDoc,
  id: string,
  from: number,
  to: number,
  versions: Version[],
  showingAppend?: string,
) {
  const a = doc.getMap("alts").setContainer(id, new LoroMap());
  const cursors = anchors(doc, from, to);
  a.set("start", cursors.start);
  a.set("end", cursors.end);
  if (showingAppend) a.set("showingAppend", showingAppend);
  const list = a.setContainer("versions", new LoroList());
  for (const v of versions) list.push(v);
}
export function attach(doc: LoroDoc, from: number, to: number, versions: Version[], by: Author) {
  const original = { from, to };
  let changed = true;
  const absorbed = new Set<string>();
  while (changed) {
    changed = false;
    for (const a of alternatives(doc)) {
      const r = interval(doc, a);
      if (!absorbed.has(a.id) && from < r.to && to > r.from) {
        absorbed.add(a.id);
        from = Math.min(from, r.from);
        to = Math.max(to, r.to);
        changed = true;
      }
    }
  }
  const source = doc.getText("mdx").toString();
  versions = versions.map((v) => ({
    ...v,
    text: source.slice(from, original.from) + (v.text ?? "") + source.slice(original.to, to),
    dim: [
      ...snippet(doc, from, original.from).dim,
      ...v.dim.map(([f, t]): [number, number] => [
        f + original.from - from,
        t + original.from - from,
      ]),
      ...snippet(doc, original.to, to).dim.map(([f, t]): [number, number] => [
        f + original.from - from + (v.text?.length ?? 0),
        t + original.from - from + (v.text?.length ?? 0),
      ]),
    ],
  }));
  for (const a of alternatives(doc)) if (absorbed.has(a.id)) stashAlternative(doc, a);
  const id = crypto.randomUUID();
  write(doc, id, from, to, [{ by, at: Date.now(), dim: [] }, ...versions]);
  doc.commit();
  return id;
}
export function propose(
  doc: LoroDoc,
  at: z.infer<typeof selectionSchema>,
  texts: string[],
  by: Author,
) {
  const { fork, from, to } = select(doc, at);
  const yaml =
    fork
      .getText("mdx")
      .toString()
      .match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0].length ?? 0;
  if (from < yaml)
    throw Error(
      "InvalidInvariant: frontmatter proposal requires explicit human --direct acceptance",
    );
  const liveAnchors = anchors(fork, from, to);
  const live = interval(doc, liveAnchors);
  const versions = texts.map((text) => {
    const agent = fork.fork();
    const target = agent.getText("mdx");
    target.update(target.toString().slice(0, from) + text + target.toString().slice(to));
    agent.commit();
    const extraction = anchors(agent, from, from + text.length);
    const merged = doc.fork();
    merged.import(agent.export({ mode: "update", from: fork.version() }));
    return { ...proposalVersion(merged, agent, liveAnchors, extraction), by, at: Date.now() };
  });
  if (live.to <= live.from) {
    const detached = versions.map((v) => stash(doc, v, "detached")!);
    doc.commit();
    return { detached };
  }
  return { alt: attach(doc, live.from, live.to, versions, by), detached: [] };
}
export function addVersion(doc: LoroDoc, id: string, text: string, by: Author) {
  const alt = doc.getMap("alts").get(id);
  if (!(alt instanceof LoroMap)) throw Error("UnknownAlt");
  const versions = alt.get("versions");
  if (!(versions instanceof LoroList)) throw Error("InvalidInvariant: alternative versions");
  const index = versions.length + appendedVersions(doc).filter((item) => item.alt === id).length;
  writeAppend(doc, crypto.randomUUID(), {
    kind: "alternative",
    alt: id,
    order: index,
    version: { text, dim: [], by, at: Date.now() },
  });
  doc.commit();
  return { alt: id, index };
}
export function flip(doc: LoroDoc, id: string, to: number | "next" | "prev") {
  const a = alternatives(doc).find((a) => a.id === id);
  if (!a) throw Error("UnknownAlt");
  const r = interval(doc, a);
  const active = a.versions.findIndex((v) => v.text === undefined);
  const index =
    typeof to === "number"
      ? to
      : (active + (to === "next" ? 1 : a.versions.length - 1)) % a.versions.length;
  const chosen = a.versions[index];
  if (!chosen) throw Error("InvalidInvariant: version index");
  if (index === active) return { active };
  const leaving = a.appends[active - a.baseCount];
  const showing = snippet(doc, r.from, r.to);
  a.versions[active] = { ...a.versions[active], ...showing };
  if (leaving) {
    const { id: key, ...entry } = leaving;
    writeAppend(doc, key, { ...entry, version: { ...entry.version, ...showing } });
  }
  const text = doc.getText("mdx");
  text.delete(r.from, Math.max(0, r.to - r.from));
  if (chosen.text) {
    doc.configTextStyle({ dim: { expand: "none" } });
    text.insert(r.from, chosen.text);
    text.unmark({ start: r.from, end: r.from + chosen.text.length }, "dim");
  }
  for (const [f, t] of chosen.dim) text.mark({ start: r.from + f, end: r.from + t }, "dim", true);
  const { text: _text, ...slot } = chosen;
  a.versions[index] = slot;
  write(
    doc,
    id,
    r.from,
    r.from + (chosen.text?.length ?? 0),
    a.versions.slice(0, a.baseCount),
    a.appends[index - a.baseCount]?.id,
  );
  doc.commit();
  return { active: index };
}
export function resolve(doc: LoroDoc, id: string, rest: "stash" | "ghost" = "stash") {
  const a = alternatives(doc).find((a) => a.id === id);
  if (!a) throw Error("UnknownAlt");
  if (rest === "stash") stashAlternative(doc, a);
  else {
    let at = interval(doc, a).to;
    for (const v of a.versions)
      if (v.text !== undefined) {
        insertSnippet(doc, at, { text: v.text, dim: v.text.length ? [[0, v.text.length]] : [] });
        at += v.text.length;
      }
    for (const append of a.appends) discardAppend(doc, append.id);
    doc.getMap("alts").delete(id);
  }
  doc.commit();
}
