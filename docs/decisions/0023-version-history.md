# 0023. Version history on the collaboration server

- **Status:** Accepted
- **Date:** 2026-11-24

## Context

The spec asks for board versions (snapshots) saved every 30 minutes of activity and on demand, a
read-only preview, and a restore that "applies the state of the version as a new change, without
rewriting history". The live document lives in the collaboration server's memory; Postgres only
has what was last persisted (up to `STORE_MAX_DEBOUNCE_MS`, 10 s, behind).

## Decision

- **Snapshots are full encoded states** (`Y.encodeStateAsUpdate`) in `board_snapshots`, with a
  `kind`: `auto`, `manual` ("Save version") or `restore` (see below), an optional label and the
  author (`null` for automatic ones; `SET NULL` when the account is deleted).
- **Writes happen on the collaboration server, reads through the API.** "Save version" and
  "Restore" are JSON requests on the Hocuspocus stateless channel of the board's connection
  (`snapshot:save`, `snapshot:restore`, answered with `snapshot:result`), validated by schemas in
  `@realtime-kanban/shared`. The server snapshots the _live_ document, so a version saved right
  after an edit contains it, and applies restores to the document every client is connected to.
  Read-only connections (viewers, archived boards) are refused. The API serves the list
  (`GET /boards/:id/snapshots`, newest 200, without states) and one version with its state
  (`GET /boards/:id/snapshots/:snapshotId`, base64) to every member, viewers included. There is
  no `POST /boards/:id/snapshots` in the API, unlike the spec's endpoint list: it could only
  snapshot the persisted, possibly stale state.
- **Automatic versions:** after each store, the server inserts an `auto` snapshot unless the board
  has a snapshot of any kind younger than `AUTO_SNAPSHOT_INTERVAL_MS` (30 minutes). The check and
  insert are one `INSERT … WHERE NOT EXISTS` statement, so several instances storing the same
  board do not both insert. Idle boards get no versions. Every new snapshot is announced to the
  board's clients (`snapshots:changed`) so open history lists refetch.
- **Restore is a diff, applied as one transaction** with origin `realtime-kanban:restore`
  (`restoreBoard` in `board-doc`): only fields that differ from the version are written, so the
  change syncs and merges with concurrent edits like any other. Columns and cards created after the
  version are _archived_, not deleted; labels created after it are deleted. Rich text descriptions
  and arrays are replaced in place, keeping the same `Y.XmlFragment`, so an open editor stays
  bound and shows the restored text. Old versions are upgraded to the current schema before they
  are applied.
- **Before restoring, the server saves the current state as a `restore` snapshot.** A restore is
  not on anyone's undo stack (per-user undo only tracks local changes, ADR 0020); restoring that
  snapshot undoes it.
- The preview decodes the version into a temporary `Y.Doc` in the browser and renders it with a
  static, read-only board.

## Consequences

- Saving and restoring need a live connection; the buttons are disabled offline.
- Snapshots are kept forever and each one is a full state; retention or pruning of old automatic
  versions can be added later without changing the format.
- Every store runs one extra indexed query for the automatic snapshot check.
