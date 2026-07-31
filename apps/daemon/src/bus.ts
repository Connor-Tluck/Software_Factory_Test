/**
 * Event fan-out.
 *
 * Every event is persisted before it is delivered, so a client that reconnects
 * with `?fromSeq=` sees exactly what a client that stayed connected saw. The
 * wildcard channel is what lets the sidebar and Command Center track many tasks
 * without opening one stream per cell.
 */

import type { FactoryEvent, FactoryEventEnvelope } from "@swf/contracts";
import { appendEvent } from "./store.js";

type Listener = (envelope: FactoryEventEnvelope) => void;

const ALL = "*";

class EventBus {
  private readonly listeners = new Map<string, Set<Listener>>();

  emit(taskId: string, runId: string | undefined, event: FactoryEvent): FactoryEventEnvelope {
    const envelope = appendEvent(taskId, runId, event);
    this.deliver(taskId, envelope);
    this.deliver(ALL, envelope);
    return envelope;
  }

  subscribe(taskId: string, listener: Listener): () => void {
    const key = taskId || ALL;
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) this.listeners.delete(key);
    };
  }

  subscribeAll(listener: Listener): () => void {
    return this.subscribe(ALL, listener);
  }

  private deliver(key: string, envelope: FactoryEventEnvelope): void {
    const set = this.listeners.get(key);
    if (!set) return;
    for (const listener of set) {
      try {
        listener(envelope);
      } catch {
        // A broken stream must never take down the run producing events for it.
      }
    }
  }
}

export const bus = new EventBus();

/** Bound emitter handed to harnesses so they never touch the store directly. */
export interface Emitter {
  (event: FactoryEvent): void;
}

export function emitterFor(taskId: string, runId: string): Emitter {
  return (event) => {
    bus.emit(taskId, runId, event);
  };
}
