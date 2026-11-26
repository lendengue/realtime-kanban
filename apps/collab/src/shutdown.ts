import type { Logger } from 'pino';

export interface GracefulShutdownOptions {
  logger: Logger;
  /** Stops accepting connections and stores every loaded document (Hocuspocus `destroy`). */
  stopServer: () => Promise<void>;
  /** Releases what the server used (database pool...), once the documents are stored. */
  close: () => Promise<void>;
  /** After this long the process gives up waiting and exits with an error. */
  timeoutMs: number;
  exit?: (code: number) => void;
}

/**
 * Returns the handler for SIGTERM and SIGINT. Closing the connections makes every client
 * reconnect, through the load balancer, to another instance; unloading the documents stores
 * them first, so no edit waiting for its debounced store is lost. A second signal while the
 * first is being handled is ignored instead of cutting the stores short.
 */
export function createShutdownHandler({
  logger,
  stopServer,
  close,
  timeoutMs,
  exit = (code) => process.exit(code),
}: GracefulShutdownOptions): (signal: NodeJS.Signals) => Promise<void> {
  let running: Promise<void> | undefined;

  const run = async (signal: NodeJS.Signals): Promise<void> => {
    logger.info({ signal }, 'shutting down: storing documents');
    const timer = setTimeout(() => {
      logger.error({ timeoutMs }, 'shutdown timed out; exiting with documents possibly unsaved');
      exit(1);
    }, timeoutMs);
    timer.unref();
    try {
      await stopServer();
      await close();
      logger.info('shutdown complete');
      exit(0);
    } catch (error) {
      logger.error(error, 'shutdown failed');
      exit(1);
    } finally {
      clearTimeout(timer);
    }
  };

  return (signal) => (running ??= run(signal));
}
