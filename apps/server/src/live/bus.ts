import { EventEmitter } from 'node:events';
import type { LiveEvent } from '@worklyn/shared';

/** In-process pub/sub for live UI updates, partitioned by organization. */
const ANY = Symbol('any');

export class LiveBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  publish(orgId: string, event: LiveEvent) {
    this.emitter.emit(orgId, event);
    this.emitter.emit(ANY, orgId, event);
  }

  /** Listen to events of every organization (used by background sync). */
  onAny(listener: (orgId: string, event: LiveEvent) => void): () => void {
    this.emitter.on(ANY, listener);
    return () => this.emitter.off(ANY, listener);
  }

  subscribe(orgId: string, listener: (event: LiveEvent) => void): () => void {
    this.emitter.on(orgId, listener);
    return () => this.emitter.off(orgId, listener);
  }
}
