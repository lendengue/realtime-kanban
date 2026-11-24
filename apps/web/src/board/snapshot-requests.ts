import type { HocuspocusProvider } from '@hocuspocus/provider';
import {
  snapshotEventSchema,
  type SnapshotError,
  type SnapshotEvent,
  type SnapshotRequestInput,
} from '@realtime-kanban/shared';
import { useEffect } from 'react';

export class SnapshotRequestError extends Error {
  constructor(readonly code: SnapshotError | 'timeout') {
    super(`Snapshot request failed: ${code}`);
    this.name = 'SnapshotRequestError';
  }
}

/** A request without its id (distributes over the request types). */
type Message<T = SnapshotRequestInput> = T extends unknown ? Omit<T, 'requestId'> : never;

function parseEvent(payload: string): SnapshotEvent | null {
  try {
    const parsed = snapshotEventSchema.safeParse(JSON.parse(payload));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Sends a save or restore request to the collab server over the stateless channel and resolves
 * with the id of the snapshot it stored (ADR 0023).
 */
export function sendSnapshotRequest(
  provider: HocuspocusProvider,
  message: Message,
): Promise<string | undefined> {
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const onStateless = ({ payload }: { payload: string }) => {
      const event = parseEvent(payload);
      if (event?.type !== 'snapshot:result' || event.requestId !== requestId) return;
      cleanup();
      if (event.ok) resolve(event.snapshotId);
      else reject(new SnapshotRequestError(event.error ?? 'failed'));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new SnapshotRequestError('timeout'));
    }, REQUEST_TIMEOUT_MS);
    const cleanup = () => {
      clearTimeout(timer);
      provider.off('stateless', onStateless);
    };
    provider.on('stateless', onStateless);
    provider.sendStateless(JSON.stringify({ ...message, requestId }));
  });
}

/** Calls `onChange` whenever someone (or the server) saves a version of this board. */
export function useSnapshotsChanged(provider: HocuspocusProvider, onChange: () => void): void {
  useEffect(() => {
    const onStateless = ({ payload }: { payload: string }) => {
      if (parseEvent(payload)?.type === 'snapshots:changed') onChange();
    };
    provider.on('stateless', onStateless);
    return () => {
      provider.off('stateless', onStateless);
    };
  }, [provider, onChange]);
}
