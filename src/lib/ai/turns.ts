import { Client } from "pg";
import { query } from "@/lib/db";

/**
 * Tutor answers running on this server, so the student can stop one.
 *
 * An answer is written to the end even when the browser goes away (a reload, a closed laptop), and saved for when the
 * student comes back. A closed connection is therefore not a stop: the student stops an answer with its own request
 * (POST /api/chat/stop). That request may reach another server instance than the one writing the answer, so the stop
 * is broadcast with Postgres NOTIFY and every instance aborts the answers it runs for that conversation.
 *
 * Trade-off: each instance keeps one extra connection open to LISTEN. If a notification is lost (the listener is
 * reconnecting, or a stop arrives in the milliseconds before it has connected), the answer runs to the end and is
 * saved whole, which is the safe way to fail. On one instance the stop is also applied directly, without the round trip.
 */

const CHANNEL = "tutor_stop";

type Registry = {
  turns: Map<string, Set<AbortController>>;
  listener?: Promise<Client | null>;
};

// Cached on globalThis so dev-mode hot reloads share one registry and one listener.
const globalForTurns = globalThis as unknown as { tutorTurns?: Registry };
const registry: Registry = (globalForTurns.tutorTurns ??= { turns: new Map() });

function abortLocal(conversationId: string) {
  for (const controller of registry.turns.get(conversationId) ?? []) controller.abort();
}

function listen(): Promise<Client | null> {
  registry.listener ??= (async () => {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    const reset = () => {
      registry.listener = undefined;
      client.end().catch(() => {});
    };
    client.on("notification", (msg) => {
      if (msg.channel === CHANNEL && msg.payload) abortLocal(msg.payload);
    });
    client.on("error", reset);
    client.on("end", () => (registry.listener = undefined));
    await client.connect();
    await client.query(`LISTEN ${CHANNEL}`);
    return client;
  })().catch((error) => {
    console.error("[turns] could not listen for stops:", error);
    registry.listener = undefined;
    return null;
  });
  return registry.listener;
}

/**
 * Register an answer being written. `signal` aborts when the student stops it, or when the answer has taken
 * `timeoutMs` (the deadline for the whole answer, so the background work really ends); `timedOut()` tells which.
 * Call `end` when it is saved.
 */
export function startTurn(
  conversationId: string,
  { timeoutMs }: { timeoutMs?: number } = {}
): { signal: AbortSignal; end: () => void; timedOut: () => boolean } {
  const controller = new AbortController();
  const set = registry.turns.get(conversationId) ?? new Set();
  set.add(controller);
  registry.turns.set(conversationId, set);
  void listen();
  let timedOut = false;
  const timer =
    timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          if (controller.signal.aborted) return;
          timedOut = true;
          controller.abort();
        }, timeoutMs);
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    end() {
      clearTimeout(timer);
      set.delete(controller);
      if (set.size === 0 && registry.turns.get(conversationId) === set) registry.turns.delete(conversationId);
    },
  };
}

/** Stop the answer being written in a conversation, on whichever instance writes it. The caller checks ownership. */
export async function stopTurn(conversationId: string) {
  abortLocal(conversationId);
  await query("SELECT pg_notify($1, $2)", [CHANNEL, conversationId]);
}
