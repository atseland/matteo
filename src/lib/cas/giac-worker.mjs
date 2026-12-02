// One Giac instance in a worker thread (upstream giacwasm.js, GPL-3, Bernard Parisse).
// The parent (giac.ts) owns the lifecycle: it terminates and replaces this worker on timeout or crash,
// so a computation that never ends can't block the app.
//
// giacwasm.js expects to run in a browser worker and reads window/navigator, so those are provided
// in a separate vm context. Adapted from graf-cas (web/korpus/giac-node.cjs).
//
// In:  { id, statements: string[] }   evaluated in order in one fresh session (restart first), so
//                                     definitions in earlier statements are visible to later ones
// Out: { type: "ready", ms }
//    | { type: "result", id, results: { output, messages }[], ms }
//    | { type: "error", id, message, ms }
// `messages` is what Giac printed while evaluating the statement (warnings, step-by-step output).
import fs from "node:fs";
import vm from "node:vm";
import { parentPort, workerData } from "node:worker_threads";

const t0 = performance.now();
const src = fs.readFileSync(workerData.giacPath, "utf8");
let caseval = null;
let messages = [];

const ctx = {
  console: { log() {}, warn() {}, error() {}, info() {} },
  performance,
  setTimeout,
  clearTimeout,
  WebAssembly,
  TextDecoder,
  TextEncoder,
  Date,
  Math,
  importScripts() {},
  postMessage() {},
  location: { href: "file:///giac/" },
  navigator: { userAgent: "Mozilla/5.0 Chrome/140" },
};
ctx.self = ctx;
ctx.window = ctx;
ctx.globalThis = ctx;
ctx.Module = {
  TOTAL_MEMORY: 268435456,
  print(text) {
    messages.push(String(text));
  },
  printErr(text) {
    messages.push(String(text));
  },
  onRuntimeInitialized() {
    caseval = ctx.Module.cwrap("caseval", "string", ["string"]);
    parentPort.postMessage({ type: "ready", ms: Math.round(performance.now() - t0) });
  },
};
vm.createContext(ctx);
vm.runInContext(src, ctx);

parentPort.on("message", ({ id, statements }) => {
  const s = performance.now();
  try {
    // Every request is independent: restart clears variables and assumptions from the previous one.
    caseval("restart");
    const results = statements.map((statement) => {
      messages = [];
      const output = String(caseval(statement));
      return { output, messages: messages.filter((m) => m.trim()) };
    });
    parentPort.postMessage({ type: "result", id, results, ms: Math.round(performance.now() - s) });
  } catch (err) {
    // After an exception from wasm (e.g. out of memory) the instance may be broken; the parent replaces it.
    parentPort.postMessage({ type: "error", id, message: String(err), ms: Math.round(performance.now() - s) });
  }
});
