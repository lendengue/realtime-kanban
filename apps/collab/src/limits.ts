import { collabCloseReasons } from '@realtime-kanban/shared';

export const DOCUMENT_TOO_LARGE = collabCloseReasons.documentTooLarge;
export const TOO_MANY_CONNECTIONS = collabCloseReasons.tooManyConnections;

/**
 * Thrown from a hook to refuse or close a connection that went over a limit. Hocuspocus sends
 * `reason` to the client and closes the document connection with `code`.
 */
export class LimitExceededError extends Error {
  readonly code = 4413;
  readonly reason: string;

  constructor(reason: string) {
    super(reason);
    this.name = 'LimitExceededError';
    this.reason = reason;
  }
}

/**
 * Counts open document connections per user on this instance. Each board a browser tab opens is
 * one connection, so the limit caps how many tabs and boards a single account keeps open.
 */
export class ConnectionLimiter {
  /** Keys (socket + document) of each user's open connections. */
  private readonly open = new Map<string, Set<string>>();

  constructor(private readonly maxPerUser: number) {}

  /** Throws when the user already holds the maximum number of connections. */
  check(userId: string): void {
    if (this.count(userId) >= this.maxPerUser) {
      throw new LimitExceededError(TOO_MANY_CONNECTIONS);
    }
  }

  /**
   * Keyed rather than counted, so a close that Hocuspocus reports for a connection that never
   * finished opening cannot push the count out of step.
   */
  opened(userId: string, key: string): void {
    let keys = this.open.get(userId);
    if (!keys) this.open.set(userId, (keys = new Set()));
    keys.add(key);
  }

  closed(userId: string, key: string): void {
    const keys = this.open.get(userId);
    keys?.delete(key);
    if (keys?.size === 0) this.open.delete(userId);
  }

  count(userId: string): number {
    return this.open.get(userId)?.size ?? 0;
  }
}

/**
 * Keeps documents under a maximum encoded size. Encoding a document on every update would cost
 * O(document) per keystroke, so the guard tracks an upper bound instead: the exact size when the
 * document is loaded or stored, plus the size of every update received since. An update that
 * would push the bound over the limit is rejected before it is applied. Updates that arrive
 * from other instances (Redis) are not counted, but each store resets the bound to the real size.
 */
export class DocumentSizeGuard {
  private readonly sizes = new Map<string, number>();

  constructor(private readonly maxBytes: number) {}

  /** Records the exact encoded size of a document (after load and after each store). */
  measured(documentName: string, bytes: number): void {
    this.sizes.set(documentName, bytes);
  }

  /** Accounts for an incoming update, or throws if it could take the document over the limit. */
  accept(documentName: string, updateBytes: number): void {
    const next = (this.sizes.get(documentName) ?? 0) + updateBytes;
    if (next > this.maxBytes) throw new LimitExceededError(DOCUMENT_TOO_LARGE);
    this.sizes.set(documentName, next);
  }

  forget(documentName: string): void {
    this.sizes.delete(documentName);
  }
}
