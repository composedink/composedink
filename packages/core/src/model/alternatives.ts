import { insertSnippet } from "./marks.ts";
import { proposalVersion } from "./proposal.ts";
import { LoroList, LoroMap, type LoroDoc } from "loro-crdt";
import { z } from "zod";
import { anchors, interval, select, type Author, selectionSchema } from "./selection.ts";
import {
  addAppend,
  appendedVersions,
  park,
  parkedVersions,
  release,
  stash,
  snippet,
  versionSchema,
  type Version,
} from "./stash.ts";
export const altSchema = z.object({
  start: z.array(z.number()),
  end: z.array(z.number()),
  versions: z.array(versionSchema),
});
const sameText = (a: Pick<Version, "text" | "dim">, b: Pick<Version, "text" | "dim">) =>
  a.text === b.text && JSON.stringify(a.dim) === JSON.stringify(b.dim);

/**
 * The stored entry, then the versions other devices added or parked that the entry does not hold.
 * A version keeps its `key` only while that record exists: another device may have released it.
 * A parked copy that repeats a listed version backs that version when nothing else does, and is
 * `spare` otherwise.
 */
function readAlternative(
  doc: LoroDoc,
  id: string,
  value: unknown,
  appends: ReturnType<typeof appendedVersions>,
  parked: ReturnType<typeof parkedVersions>,
) {
  const entry = altSchema.parse(value instanceof LoroMap ? value.toJSON() : value);
  const folded = new Set(entry.versions.flatMap(({ key }) => (key === undefined ? [] : [key])));
  const live = new Set([...appends, ...parked].map(({ key }) => key));
  const versions: Version[] = [
    ...entry.versions.map(({ key, ...version }) =>
      key !== undefined && live.has(key) ? { ...version, key } : version,
    ),
    ...appends
      .filter((v) => v.alt === id && !folded.has(v.key))
      .map(({ key, version }) => ({ ...version, key })),
  ];
  const spare: string[] = [];
  const loose = parked.filter((v) => v.alt === id && !folded.has(v.key));
  if (loose.length) {
    const r = interval(doc, entry);
    const showing = snippet(doc, r.from, r.to);
    for (const { key, version } of loose) {
      const twin = versions.findIndex((v) => sameText(v.text === undefined ? showing : v, version));
      if (twin < 0) versions.push({ ...version, key });
      else if (versions[twin].text !== undefined && versions[twin].key === undefined)
        versions[twin] = { ...versions[twin], key };
      else spare.push(key);
    }
  }
  return { ...entry, id, folded, versions, spare };
}

export function alternatives(doc: LoroDoc) {
  if (!doc.getShallowValue().alts) return [];
  const appends = appendedVersions(doc);
  const parked = parkedVersions(doc);
  return doc
    .getMap("alts")
    .entries()
    .map(([id, value]) => readAlternative(doc, id, value, appends, parked));
}

function removeAlternative(doc: LoroDoc, alt: ReturnType<typeof readAlternative>) {
  for (const { key } of alt.versions) if (key !== undefined) release(doc, key);
  for (const key of alt.spare) release(doc, key);
  doc.getMap("alts").delete(alt.id);
}

export function stashAlternative(doc: LoroDoc, alt: ReturnType<typeof readAlternative>) {
  for (const v of alt.versions) stash(doc, v, "alt");
  removeAlternative(doc, alt);
}
export function altViews(doc: LoroDoc) {
  return alternatives(doc).map((a) => ({
    id: a.id,
    ...interval(doc, a),
    active: a.versions.findIndex((v) => v.text === undefined),
    count: a.versions.length,
    versions: a.versions.map(({ key: _key, ...v }) => ({
      ...v,
      ...(v.text === undefined ? snippet(doc, interval(doc, a).from, interval(doc, a).to) : {}),
    })),
  }));
}
function write(doc: LoroDoc, id: string, from: number, to: number, versions: Version[]) {
  const a = doc.getMap("alts").setContainer(id, new LoroMap());
  const cursors = anchors(doc, from, to);
  a.set("start", cursors.start);
  a.set("end", cursors.end);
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
function append(
  doc: LoroDoc,
  alt: ReturnType<typeof readAlternative>,
  texts: string[],
  by: Author,
) {
  texts.forEach((text, n) =>
    addAppend(doc, {
      alt: alt.id,
      order: alt.versions.length + n,
      version: { text, dim: [], by, at: Date.now() },
    }),
  );
  doc.commit();
}
export function addVersion(doc: LoroDoc, id: string, text: string, by: Author) {
  const alt = alternatives(doc).find((a) => a.id === id);
  if (!alt) throw Error("UnknownAlt");
  append(doc, alt, [text], by);
  return { alt: id, index: alt.versions.length };
}
/** Adds several versions at once; they go to the stash when the alternative is gone. */
export function addVersions(doc: LoroDoc, id: string, texts: string[], by: Author) {
  const alt = alternatives(doc).find((a) => a.id === id);
  if (alt) {
    append(doc, alt, texts, by);
    return { alt: id, detached: [] };
  }
  const detached = texts.flatMap(
    (text) => stash(doc, { text, dim: [], by, at: Date.now() }, "detached") ?? [],
  );
  doc.commit();
  return { detached };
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
  const leaving = { ...a.versions[active], ...snippet(doc, r.from, r.to) };
  for (const key of [leaving.key, chosen.key, ...a.spare]) if (key !== undefined) release(doc, key);
  a.versions[active] = { ...leaving, key: park(doc, id, leaving) };
  const text = doc.getText("mdx");
  text.delete(r.from, Math.max(0, r.to - r.from));
  if (chosen.text) {
    doc.configTextStyle({ dim: { expand: "none" } });
    text.insert(r.from, chosen.text);
    text.unmark({ start: r.from, end: r.from + chosen.text.length }, "dim");
  }
  for (const [f, t] of chosen.dim) text.mark({ start: r.from + f, end: r.from + t }, "dim", true);
  const { text: _text, key: _key, ...slot } = chosen;
  a.versions[index] = slot;
  write(doc, id, r.from, r.from + (chosen.text?.length ?? 0), a.versions);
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
    removeAlternative(doc, a);
  }
  doc.commit();
}
