import { Engine, type Snapshot } from "../sim/engine";

export type ToWorker =
  | { type: "start"; seed: number }
  | { type: "speed"; x: number }
  | { type: "paused"; paused: boolean };

export type FromWorker = { type: "snapshot"; snap: Snapshot };

/** What the UI talks to. The real one is a Web Worker; tests use an inline one. */
export interface FeedSource {
  subscribe(cb: (s: Snapshot) => void): () => void;
  setSpeed(x: number): void;
  setPaused(paused: boolean): void;
  dispose(): void;
}

export function workerSource(seed: number): FeedSource {
  const worker = new Worker(new URL("./feed.worker.ts", import.meta.url), { type: "module" });
  const subs = new Set<(s: Snapshot) => void>();
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    if (e.data.type === "snapshot") for (const cb of subs) cb(e.data.snap);
  };
  const send = (m: ToWorker) => worker.postMessage(m);
  send({ type: "start", seed });
  return {
    subscribe(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    setSpeed: (x) => send({ type: "speed", x }),
    setPaused: (paused) => send({ type: "paused", paused }),
    dispose: () => worker.terminate(),
  };
}

/** Synchronous source for tests: call `advance(seconds)` to move time. */
export function inlineSource(seed = 7): FeedSource & { advance(seconds: number): void; speed: number; paused: boolean } {
  const engine = new Engine({ seed });
  const subs = new Set<(s: Snapshot) => void>();
  const src = {
    speed: 1,
    paused: false,
    advance(seconds: number) {
      const snap = engine.tick(seconds);
      for (const cb of subs) cb(snap);
    },
    subscribe(cb: (s: Snapshot) => void) {
      subs.add(cb);
      return () => {
        subs.delete(cb);
      };
    },
    setSpeed(x: number) {
      src.speed = x;
    },
    setPaused(p: boolean) {
      src.paused = p;
    },
    dispose() {
      subs.clear();
    },
  };
  return src;
}
