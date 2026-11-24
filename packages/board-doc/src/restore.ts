import * as Y from 'yjs';

import type { OperationOptions } from './operations.js';
import { upgradeBoard } from './rich-text.js';
import { getCards, getColumns, getLabels, getMeta, type YRecord } from './schema.js';

/** JSON with sorted object keys, so equal content compares equal whatever the insertion order. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) => {
    if (nested === null || typeof nested !== 'object' || Array.isArray(nested)) return nested;
    return Object.fromEntries(
      Object.entries(nested as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  });
}

const sameContent = (a: Y.AbstractType<unknown>, b: Y.AbstractType<unknown>) =>
  stableJson(a.toJSON()) === stableJson(b.toJSON());

const cloneValue = (value: unknown): unknown =>
  value instanceof Y.AbstractType ? (value as Y.AbstractType<unknown>).clone() : value;

/**
 * Replaces the content of `target` with a copy of `source`'s, keeping the `target` instance.
 * Keeping it matters: an open rich text editor stays bound to the same `Y.XmlFragment` and shows
 * the restored text instead of losing its binding. Returns `false` for types it cannot update in
 * place (none in the current schema); the caller then replaces the field.
 */
function replaceContent(target: Y.AbstractType<unknown>, source: Y.AbstractType<unknown>): boolean {
  if (target instanceof Y.XmlFragment && source instanceof Y.XmlFragment) {
    target.delete(0, target.length);
    target.insert(
      0,
      source.toArray().map((node) => (node as Y.XmlElement | Y.XmlText).clone()),
    );
    return true;
  }
  if (target instanceof Y.Array && source instanceof Y.Array) {
    target.delete(0, target.length);
    target.insert(0, source.toArray().map(cloneValue));
    return true;
  }
  return false;
}

/** Makes `target` hold the same fields as `source`, writing only what differs. */
function syncRecord(target: YRecord, source: YRecord): void {
  source.forEach((value, key) => {
    const current = target.get(key);
    if (value instanceof Y.AbstractType) {
      const sourceType = value as Y.AbstractType<unknown>;
      if (current instanceof Y.AbstractType && current.constructor === sourceType.constructor) {
        const currentType = current as Y.AbstractType<unknown>;
        if (sameContent(currentType, sourceType) || replaceContent(currentType, sourceType)) return;
      }
      target.set(key, sourceType.clone());
      return;
    }
    if (current instanceof Y.AbstractType || stableJson(current) !== stableJson(value)) {
      target.set(key, value);
    }
  });
  for (const key of [...target.keys()]) {
    if (!source.has(key)) target.delete(key);
  }
}

/**
 * Syncs one top-level collection. Records the version does not have (created after it) are passed
 * to `drop`: columns and cards are archived rather than deleted, so nothing made since the version
 * becomes unreachable.
 */
function syncCollection(
  target: Y.Map<YRecord>,
  source: Y.Map<YRecord>,
  drop: (record: YRecord, id: string) => void,
): void {
  source.forEach((record, id) => {
    const current = target.get(id);
    if (current instanceof Y.Map) syncRecord(current, record);
    else target.set(id, record.clone());
  });
  for (const [id, record] of [...target.entries()]) {
    if (!source.has(id)) drop(record, id);
  }
}

const archive = (record: YRecord) => {
  if (record.get('archived') !== true) record.set('archived', true);
};

/**
 * Restores an earlier version of the board as one new change (spec 6.7): the history is not
 * rewritten, the difference between the current state and `version` is applied in a single
 * transaction, so it syncs to everyone like any other edit and merges with concurrent ones.
 *
 * After the restore, `doc` reads exactly like `version`, except that columns and cards created
 * since the version are archived instead of removed. `version` is upgraded to the current schema
 * in place first, so restoring an old snapshot never brings back a legacy field.
 */
export function restoreBoard(doc: Y.Doc, version: Y.Doc, options: OperationOptions = {}): void {
  upgradeBoard(version);
  doc.transact(() => {
    syncRecord(getMeta(doc), getMeta(version));
    syncCollection(getColumns(doc), getColumns(version), archive);
    syncCollection(getCards(doc), getCards(version), archive);
    syncCollection(getLabels(doc), getLabels(version), (_record, id) => getLabels(doc).delete(id));
  }, options.origin);
}

/** Loads an encoded state (e.g. a stored snapshot) into a new, detached document. */
export function decodeBoardState(state: Uint8Array): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  return doc;
}
