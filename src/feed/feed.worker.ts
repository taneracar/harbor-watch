/// <reference lib="webworker" />
// All feed parsing, correlation and the O(n²) CPA pass run here, off the main
// thread. The UI thread only receives a compact snapshot 4× per second.

import { Engine } from "../sim/engine";
import type { FromWorker, ToWorker } from "./source";

const FRAME_MS = 250;
let engine: Engine | null = null;
let speed = 1;
let paused = false;
let carry = 0; // fractional simulated seconds not yet stepped

const post = (m: FromWorker) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === "start") {
    engine = new Engine({ seed: m.seed });
    post({ type: "snapshot", snap: engine.tick(1) });
  } else if (m.type === "speed") {
    speed = m.x;
  } else if (m.type === "paused") {
    paused = m.paused;
  }
};

setInterval(() => {
  if (!engine || paused) return;
  carry += (speed * FRAME_MS) / 1000;
  const whole = Math.floor(carry);
  if (whole < 1) return;
  carry -= whole;
  post({ type: "snapshot", snap: engine.tick(whole) });
}, FRAME_MS);
