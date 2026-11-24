import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import {
  addChecklistItem,
  archiveCard,
  createCard,
  createColumn,
  createLabel,
  getCardDescription,
  moveCard,
  renameColumn,
  setBoardTitle,
  setColumnWipLimit,
  toggleCardAssignee,
  toggleCardLabel,
  toggleChecklistItem,
  updateCard,
} from './operations.js';
import { readBoard } from './read.js';
import { decodeBoardState, restoreBoard } from './restore.js';
import { plainTextToParagraphs } from './rich-text.js';
import { getCards } from './schema.js';
import { allCardIds, columnIds, createReplicas, syncAll } from './test/helpers.js';

const snapshot = (doc: Y.Doc) => decodeBoardState(Y.encodeStateAsUpdate(doc));

function setDescription(doc: Y.Doc, cardId: string, text: string) {
  const fragment = getCardDescription(doc, cardId);
  doc.transact(() => {
    fragment.delete(0, fragment.length);
    fragment.insert(0, plainTextToParagraphs(text));
  });
}

/** A board with one detailed card, plus the snapshot taken right after. */
function boardWithVersion() {
  const [doc] = createReplicas(1, 'Launch') as [Y.Doc];
  const [todo, doing] = columnIds(doc) as [string, string];
  const urgent = createLabel(doc, { name: 'Urgent', color: 'red' });
  const card = createCard(doc, { columnId: todo, title: 'Ship it', createdBy: 'alice' });
  toggleCardLabel(doc, card, urgent);
  toggleCardAssignee(doc, card, 'bob');
  updateCard(doc, card, { dueDate: '2026-12-01' });
  addChecklistItem(doc, card, { text: 'Tests' });
  setDescription(doc, card, 'Original plan');
  return { doc, todo, doing, urgent, card, version: snapshot(doc) };
}

describe('restoreBoard', () => {
  it('brings back the title, columns and every card field of the version', () => {
    const { doc, todo, doing, urgent, card, version } = boardWithVersion();
    const expected = readBoard(version);

    setBoardTitle(doc, 'Renamed');
    renameColumn(doc, todo, 'Backlog');
    setColumnWipLimit(doc, todo, 3);
    moveCard(doc, card, doing);
    updateCard(doc, card, { title: 'Changed', dueDate: null });
    toggleCardLabel(doc, card, urgent);
    toggleCardAssignee(doc, card, 'carol');
    const item = readBoard(doc).columns[1]?.cards[0]?.checklist[0]?.id ?? '';
    toggleChecklistItem(doc, card, item);
    addChecklistItem(doc, card, { text: 'Docs' });
    setDescription(doc, card, 'Different plan');

    restoreBoard(doc, version);
    expect(readBoard(doc)).toEqual(expected);
  });

  it('archives columns and cards created after the version and removes newer labels', () => {
    const { doc, todo, version } = boardWithVersion();
    const later = createCard(doc, { columnId: todo, title: 'Later', createdBy: 'bob' });
    const review = createColumn(doc, { title: 'Review' });
    createLabel(doc, { name: 'Later label', color: 'blue' });

    restoreBoard(doc, version);
    const view = readBoard(doc);
    expect(view.columns).toEqual(readBoard(version).columns);
    expect(view.labels).toEqual(readBoard(version).labels);
    expect(view.archivedCards.map((c) => c.id)).toEqual([later]);
    expect(view.archivedColumns.map((c) => c.id)).toEqual([review]);
  });

  it('recreates records that were removed and unarchives archived ones', () => {
    const { doc, card, version } = boardWithVersion();
    archiveCard(doc, card);
    getCards(doc).delete(card);
    restoreBoard(doc, version);
    expect(readBoard(doc)).toEqual(readBoard(version));

    archiveCard(doc, card);
    restoreBoard(doc, version);
    expect(readBoard(doc)).toEqual(readBoard(version));
  });

  it('keeps the description instance, so an open editor stays bound to it', () => {
    const { doc, card, version } = boardWithVersion();
    const fragment = getCardDescription(doc, card);
    setDescription(doc, card, 'Different plan');
    restoreBoard(doc, version);
    expect(getCardDescription(doc, card)).toBe(fragment);
    expect(readBoard(doc).columns[0]?.cards[0]?.description).toBe('Original plan');
  });

  it('runs in one transaction with the given origin and writes nothing when already equal', () => {
    const { doc, card, version } = boardWithVersion();
    const origins: unknown[] = [];
    const updates: Uint8Array[] = [];
    doc.on('afterTransaction', (transaction: Y.Transaction) => origins.push(transaction.origin));
    doc.on('update', (update: Uint8Array) => updates.push(update));

    restoreBoard(doc, version, { origin: 'restore' });
    expect(updates).toHaveLength(0);

    updateCard(doc, card, { title: 'Changed' });
    origins.length = 0;
    restoreBoard(doc, version, { origin: 'restore' });
    expect(origins).toEqual(['restore']);
  });

  it('upgrades a legacy version before restoring it', () => {
    const { doc, card } = boardWithVersion();
    const legacy = snapshot(doc);
    const text = new Y.Text('Legacy text');
    getCards(legacy).get(card)?.set('description', text);

    restoreBoard(doc, legacy);
    expect(getCards(doc).get(card)?.get('description')).toBeInstanceOf(Y.XmlFragment);
    expect(readBoard(doc).columns[0]?.cards[0]?.description).toBe('Legacy text');
  });

  it('replaces a field whose type differs from the version', () => {
    const { doc, card, version } = boardWithVersion();
    getCards(doc).get(card)?.set('labels', 'not an array');
    getCards(doc).get(card)?.set('title', new Y.Text('not a string'));
    restoreBoard(doc, version);
    expect(readBoard(doc)).toEqual(readBoard(version));
  });

  it('is an ordinary change: replicas converge with edits made concurrently', () => {
    const { doc, todo, card, version } = boardWithVersion();
    const [other] = createReplicas(1) as [Y.Doc];
    syncAll([doc, other]);
    updateCard(doc, card, { title: 'Changed' });
    syncAll([doc, other]);

    restoreBoard(doc, version);
    const concurrent = createCard(other, { columnId: todo, title: 'Meanwhile', createdBy: 'bob' });
    syncAll([doc, other]);

    const view = readBoard(doc);
    expect(readBoard(other)).toEqual(view);
    expect(view.columns[0]?.cards.map((c) => c.title)).toEqual(['Ship it', 'Meanwhile']);
    expect(new Set(allCardIds(view))).toEqual(new Set([card, concurrent]));
  });
});
