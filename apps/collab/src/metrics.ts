import type { Hocuspocus } from '@hocuspocus/server';
import { Counter, Gauge, Registry, collectDefaultMetrics } from 'prom-client';

/** Prometheus metrics of one collab instance, served at `GET /metrics`. */
export class CollabMetrics {
  readonly registry = new Registry();

  readonly rejectedTotal = new Counter({
    name: 'collab_rejected_total',
    help: 'Connections and messages rejected by a limit or by authentication.',
    labelNames: ['reason'] as const,
    registers: [this.registry],
  });

  readonly storesTotal = new Counter({
    name: 'collab_document_stores_total',
    help: 'Documents written to Postgres.',
    registers: [this.registry],
  });

  /** Set once the server is listening; until then the gauges report 0. */
  private instance: Hocuspocus | null = null;

  constructor() {
    collectDefaultMetrics({ register: this.registry });
    const read = (pick: (instance: Hocuspocus) => number) => () => {
      return this.instance ? pick(this.instance) : 0;
    };
    const connections = read((instance) => instance.getConnectionsCount());
    const documents = read((instance) => instance.getDocumentsCount());
    new Gauge({
      name: 'collab_connections',
      help: 'Open document connections (one per board a client has open).',
      registers: [this.registry],
      collect() {
        this.set(connections());
      },
    });
    new Gauge({
      name: 'collab_documents_loaded',
      help: 'Board documents loaded in memory.',
      registers: [this.registry],
      collect() {
        this.set(documents());
      },
    });
  }

  attach(instance: Hocuspocus): void {
    this.instance = instance;
  }
}
