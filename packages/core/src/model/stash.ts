import { insertSnippet } from "./marks.ts";
import { interval, anchors } from "./selection.ts";
import { Cursor, type LoroDoc } from "loro-crdt";
import { z } from "zod";
import { select, authorSchema, type selectionSchema } from "./selection.ts";
export const versionSchema = z.object({
  text: z.string().optional(),
  key: z.string().optional(),
  dim: z.array(z.tuple([z.number(), z.number()])).default([]),
  by: authorSchema,
  at: z.number(),
});
export type Version = z.infer<typeof versionSchema>;
const stashVersion = versionSchema.omit({ key: true }).required({ text: true });
export const stashSchema = stashVersion.extend({
  id: z.string(),
  reason: z.enum(["alt", "cut", "detached"]),
});
const appendedSchema = z.object({
  alt: z.string(),
  order: z.number(),
  version: stashVersion,
});
const parkedSchema = appendedSchema.omit({ order: true });
const byKey = (a: { key: string }, b: { key: string }) =>
  a.key < b.key ? -1 : a.key > b.key ? 1 : 0;

export function appendedVersions(doc: LoroDoc) {
  const roots = doc.getShallowValue();
  if (!roots.altAppends) return [];
  const used = roots.altAppendsUsed ? doc.getMap("altAppendsUsed") : undefined;
  return doc
    .getMap("altAppends")
    .entries()
    .filter(([key]) => used?.get(key) !== true)
    .map(([key, value]) => ({ key, ...appendedSchema.parse(value) }))
    .sort((a, b) => a.order - b.order || byKey(a, b));
}

export function addAppend(doc: LoroDoc, entry: z.infer<typeof appendedSchema>) {
  doc.getMap("altAppends").set(crypto.randomUUID(), entry);
}

export function appendUsed(doc: LoroDoc, key: string) {
  return !!doc.getShallowValue().altAppendsUsed && doc.getMap("altAppendsUsed").get(key) === true;
}

/**
 * The copies a flip keeps of the text it moves out of the prose. A flip rewrites the whole
 * alternative, so a removal or another flip arriving from another device can replace that entry;
 * the copy is written under a key no other device has seen, so only an operation that has read it
 * can release it.
 */
export function parkedVersions(doc: LoroDoc) {
  if (!doc.getShallowValue().altParked) return [];
  return doc
    .getMap("altParked")
    .entries()
    .map(([key, value]) => ({ key, ...parkedSchema.parse(value) }))
    .sort((a, b) => a.version.at - b.version.at || byKey(a, b));
}

export function park(doc: LoroDoc, alt: string, { key: _key, ...version }: Version) {
  const key = crypto.randomUUID();
  doc.getMap("altParked").set(key, { alt, version: stashVersion.parse(version) });
  return key;
}

export function release(doc: LoroDoc, key: string) {
  const roots = doc.getShallowValue();
  if (roots.altParked && doc.getMap("altParked").get(key) !== undefined)
    doc.getMap("altParked").delete(key);
  else if (
    roots.altAppends &&
    doc.getMap("altAppends").get(key) !== undefined &&
    !appendUsed(doc, key)
  )
    doc.getMap("altAppendsUsed").set(key, true);
}

function storedStash(doc: LoroDoc) {
  return doc.getShallowValue().stash ? doc.getMovableList("stash") : undefined;
}

export function stashList(doc: LoroDoc) {
  const list = storedStash(doc);
  const alts = doc.getShallowValue().alts ? doc.getMap("alts") : undefined;
  return [
    ...(list?.toArray() ?? []).map((v) => stashSchema.parse(v)),
    ...[...appendedVersions(doc), ...parkedVersions(doc)].flatMap(({ key, alt, version }) =>
      alts?.get(alt) === undefined ? [{ ...version, id: key, reason: "alt" as const }] : [],
    ),
  ];
}

function deleteStash(doc: LoroDoc, id: string, index: number) {
  const list = storedStash(doc);
  if (list && index < list.length) list.delete(index, 1);
  else release(doc, id);
}
export function stash(
  doc: LoroDoc,
  v: Version,
  reason: "alt" | "detached" | "cut",
  id: string = crypto.randomUUID(),
) {
  if (v.text === undefined) return;
  const { key: _key, ...entry } = v;
  doc.getMovableList("stash").push({ ...entry, text: v.text, id, reason });
  return id;
}
export function snippet(doc: LoroDoc, from: number, to: number) {
  let offset = 0;
  const dim: [number, number][] = [];
  for (const part of doc.getText("mdx").toDelta()) {
    const end = offset + (part.insert?.length ?? 0);
    if (to > from && part.attributes?.dim && end > from && offset < to)
      dim.push([Math.max(offset, from) - from, Math.min(end, to) - from]);
    offset = end;
  }
  return { text: doc.getText("mdx").toString().slice(from, to), dim };
}

export function cut(doc: LoroDoc, at: z.infer<typeof selectionSchema>) {
  const { fork, from, to } = select(doc, at);
  const range = interval(doc, anchors(fork, from, to));
  if (range.to <= range.from) throw Error("DetachedTarget: cut selection removed");
  const item = stash(
    doc,
    { ...snippet(doc, range.from, range.to), by: { kind: "human" }, at: Date.now() },
    "cut",
  )!;
  doc.getText("mdx").delete(range.from, range.to - range.from);
  doc.commit();
  return { item };
}
export function restore(doc: LoroDoc, id: string, at: z.infer<typeof selectionSchema>) {
  const list = stashList(doc),
    index = list.findIndex((v) => v.id === id);
  if (index < 0) throw Error("UnknownStash");
  const { fork, from, to } = select(doc, at);
  if (from !== to) throw Error("InvalidInvariant: restore needs an insertion anchor");
  const text = fork.getText("mdx");
  if (text.length === 0) {
    if (doc.getText("mdx").length !== 0)
      throw Error("DetachedTarget: empty insertion anchor changed");
    insertSnippet(doc, 0, list[index]);
    deleteStash(doc, id, index);
    doc.commit();
    return;
  }
  const cursor = text.getCursor(
    from < text.length
      ? from
      : from > 1 && /[\uDC00-\uDFFF]/.test(text.toString()[from - 1])
        ? from - 2
        : Math.max(0, from - 1),
    from < text.length ? -1 : 1,
  );
  if (!cursor) throw Error("DetachedTarget: insertion anchor unavailable");
  const p = doc.getCursorPos(Cursor.decode(cursor.encode()));
  if (!p || p.update) throw Error("DetachedTarget: insertion anchor deleted");
  insertSnippet(
    doc,
    p.offset +
      (p.side === 1
        ? String.fromCodePoint(doc.getText("mdx").toString().codePointAt(p.offset) ?? 0).length
        : 0),
    list[index],
  );
  deleteStash(doc, id, index);
  doc.commit();
}
/** Deletes a stash entry by id; removing an entry that is already gone changes nothing. */
export function removeStash(doc: LoroDoc, id: string) {
  const index = stashList(doc).findIndex((v) => v.id === id);
  if (index < 0) return { item: id, removed: false };
  deleteStash(doc, id, index);
  doc.commit();
  return { item: id, removed: true };
}
