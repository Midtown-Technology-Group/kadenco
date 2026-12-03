// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync, statSync, openSync, fstatSync, closeSync } from "node:fs";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { SynchronousTimings } from "./synchronous-timings.mjs";
import type { AddressInfo } from "node:net";
import type { Backend } from "./contracts.mjs";
import type { Policy } from "./config.mjs";
import { configSchema } from "./config.mjs";
import { Store } from "./store.mjs";
import { Bridge } from "./bridge.mjs";
import { postWebhook } from "./webhook.mjs";
import { httpServer } from "./server.mjs";
import { localSource } from "./local-source.mjs";
import { fleetReader, type FleetReader } from "./fleet-read.mjs";
import { Commands } from "./commands.mjs";
import { withFleetSessions } from "./fleet-source.mjs";
import { collaborationServer } from "./collaboration-http.mjs";
import { diagnosticContext, diagnoseWorkerCycle } from "./diagnostics.mjs";
import type { Server } from "node:http";

/** Trusted embedding boundary. A runtime owns both HTTP admission and the only
 * observation/delivery loop; it cannot accidentally run alongside local delivery. */
export type SidecarRuntime = {
  collaboration?: Server & { stopStreams?: () => void };
  cycle(): Promise<void>;
  close(): Promise<void>;
} & ({ mcp: Server; outboundOnly?: false } | { mcp?: never; outboundOnly: true });

export interface SidecarOptions {
  configPath?: string;
  stateKey?: Buffer;
  // Operator-owned startup composition only. Never a remote tool argument,
  // selectable module, credential provider or authorization bypass.
  backendFactory?: (policy: Policy) => Backend | Promise<Backend>;
  runtimeFactory?: (bridge: Bridge) => SidecarRuntime | Promise<SidecarRuntime>;
  // Trusted embedding validation runs on every policy read, including before
  // opening the writable Store. It cannot replace or relax config validation.
  validatePolicy?: (policy: Policy) => void;
}
export interface Sidecar {
  address(): AddressInfo | null;
  shutdown(): Promise<void>;
}
function projectionBackend(config: Policy): Backend {
  if (!config.source || config.localClient || config.fleetHelperPath)
    throw Error(
      "Public profile requires local-projection source; private helper profiles are not bundled",
    );
  return localSource(config.source.databasePath);
}

// Preserve the embedding API's fallback across retries/restarts without leaving
// the raw key in the environment inherited by SSH/native helper children.
let environmentKey: Buffer | undefined;

// Importing this module has no process, signal, model or network side effects.
/**
 * Live policy reader: every read reflects the file as it is now. Parsing and
 * schema-validating it cost ~1.5 ms per read, and the fleet loop reads it
 * several times per thread per cycle, so the parsed value is reused while the
 * file's identity (size, modification and change times, inode, device) is
 * unchanged; any edit or replacement re-parses on the next read, and an invalid
 * file keeps failing. The file is opened on every read (on NFS that revalidates
 * attributes), and the value is re-parsed at least every `maxAgeMs` regardless,
 * so a filesystem that reports unchanged metadata for changed contents delays a
 * policy change (such as a revocation) by at most that long. The trusted
 * `validate` hook still runs on every read, and each caller gets its own copy.
 */
export const POLICY_MAX_AGE_MS = 5000;
export function livePolicy(
  configPath: string,
  validate?: (policy: Policy) => void,
  monotonic: () => number = () => performance.now(),
  maxAgeMs = POLICY_MAX_AGE_MS,
) {
  let parsed: { identity: string; at: number; value: Policy } | undefined;
  return (): Policy => {
    // One open descriptor: the identity and the contents come from the same
    // file, so a replacement between a path stat and a path read cannot pair
    // one file's identity with another's contents.
    const fd = openSync(configPath, "r");
    try {
      const s = fstatSync(fd, { bigint: true });
      const identity = [s.size, s.mtimeNs, s.ctimeNs, s.ino, s.dev].join(":");
      const now = monotonic();
      if (parsed?.identity !== identity || !(now - parsed.at < maxAgeMs)) {
        // A failed read forgets the old value, so no later file can match it.
        parsed = undefined;
        parsed = {
          identity,
          at: now,
          value: configSchema.parse(JSON.parse(readFileSync(fd, "utf8"))),
        };
      }
    } finally {
      closeSync(fd);
    }
    const value = structuredClone(parsed.value);
    validate?.(value);
    return value;
  };
}
export async function startSidecar(options: SidecarOptions = {}): Promise<Sidecar> {
  const configPath = options.configPath ?? process.env.EDDIE_T3_CONFIG;
  if (process.env.EDDIE_T3_STATE_KEY !== undefined)
    environmentKey = Buffer.from(process.env.EDDIE_T3_STATE_KEY, "base64");
  delete process.env.EDDIE_T3_STATE_KEY;
  const key = options.stateKey ?? environmentKey;
  if (!configPath || !key) throw Error("EDDIE_T3_CONFIG and EDDIE_T3_STATE_KEY required");
  if (key.length !== 32) throw Error("32_byte_state_key_required");
  const synchronous = new SynchronousTimings();
  const read = livePolicy(configPath, options.validatePolicy);
  const policy = () => synchronous.measure("policy", read);
  const config = policy();
  if (process.platform !== "win32" && statSync(config.stateDirectory).mode & 0o077)
    throw Error("state_directory_must_be_private");
  let store: Store | undefined, backend: Backend | undefined, reader: FleetReader | undefined;
  let server: Server | undefined;
  let collaboration: SidecarRuntime["collaboration"];
  let runtime: SidecarRuntime | undefined;
  let stopped = false,
    inFlight = Promise.resolve(),
    stopping: Promise<void> | undefined;
  let firstPollTimer: ReturnType<typeof setTimeout> | undefined;
  let polling: Promise<() => Promise<void>> | undefined;
  const eventLoop = monitorEventLoopDelay({ resolution: 20 });
  const shutdown = () =>
    (stopping ??= (async () => {
      stopped = true;
      clearTimeout(firstPollTimer);
      eventLoop.disable();
      // Load the shutdown runtime after stopping poll admission, off the
      // standalone listener's cold-start path.
      const [Effect, Result] = await Promise.all([
        import("effect/Effect"),
        import("effect/Result"),
      ]);
      const attemptCleanup = (close: () => unknown) =>
        Effect.result(
          Effect.tryPromise({
            try: async () => {
              await close();
            },
            catch: (error) => error,
          }),
        );
      return Effect.runPromise(
        Effect.gen(function* () {
          const streams = yield* attemptCleanup(() => collaboration?.stopStreams?.());
          const listeners = yield* Effect.forEach(
            [server, collaboration].filter((listener) => listener !== undefined),
            (s) =>
              attemptCleanup(
                () =>
                  new Promise<void>((resolve, reject) => {
                    if (!s.listening) return resolve();
                    s.close((error) => (error ? reject(error) : resolve()));
                  }),
              ),
            { concurrency: "unbounded" },
          );
          const poll = yield* attemptCleanup(async () => (await polling)?.());
          const drained = yield* attemptCleanup(() => inFlight);
          const resources = yield* Effect.forEach(
            [
              () => runtime?.close(),
              () => reader?.close(),
              () => backend?.close(),
              () => store?.close(),
            ],
            attemptCleanup,
          );
          const errors = [streams, ...listeners, poll, drained, ...resources]
            .filter(Result.isFailure)
            .map((result) => result.failure);
          if (errors.length) throw new AggregateError(errors, "sidecar shutdown failed");
        }),
      );
    })());
  try {
    backend = await (options.backendFactory ?? projectionBackend)(config);
    store = new Store(config.stateDirectory + "/bridge.db", key);
    synchronous.wrap(store, "store", [
      "get",
      "all",
      "put",
      "insert",
      "audit",
      "diagnostic",
      "transaction",
    ]);
    synchronous.wrap(backend, "backend", ["read"]);
    reader = config.fleetRead ? await fleetReader(policy, store) : undefined;
    if (config.source) backend = withFleetSessions(backend, reader, policy);
    const bridge = new Bridge({
      store,
      backend,
      policy,
      post: (url, headers, body) =>
        postWebhook(url, headers, body, policy().callbackHosts, undefined, () =>
          bridge.effectGuard?.(),
        ),
    });
    if (reader) bridge.fleetReads = reader;
    if (config.nativeDelivery) bridge.commands = new Commands({ policy, store, reader });
    runtime = await options.runtimeFactory?.(bridge);
    if (options.runtimeFactory && !runtime) throw Error("runtime_required");
    if (runtime && config.collaboration?.enabled && !runtime.collaboration)
      throw Error("runtime_collaboration_required");
    server = runtime ? runtime.mcp : httpServer(bridge);
    if (!server && runtime?.outboundOnly !== true) throw Error("runtime_listener_required");
    if (server) {
      const listener = server;
      await new Promise<void>((resolve, reject) => {
        listener.once("error", reject);
        listener.listen(config.port ?? 41880, "127.0.0.1", resolve);
      });
    }
    collaboration = config.collaboration?.enabled
      ? runtime
        ? runtime.collaboration
        : collaborationServer(bridge)
      : undefined;
    if (collaboration)
      await new Promise<void>((resolve, reject) => {
        collaboration.once("error", reject);
        collaboration.listen(config.collaboration.port, "127.0.0.1", resolve);
      });
    eventLoop.enable();
    async function cycle(): Promise<void> {
      if (stopped) return;
      try {
        await diagnosticContext("worker", "event_cycle", async () => {
          await diagnoseWorkerCycle(
            (e) => store.diagnostic(e),
            eventLoop,
            async () => {
              if (runtime) return runtime.cycle();
              await bridge.observe();
              await bridge.deliver();
              await bridge.fleetEvents.observe();
              await bridge.deliver();
            },
            () => synchronous.take(),
          );
        });
      } catch {
        store.audit("worker.cycle", "bridge", "failed");
      }
    }
    inFlight = cycle();
    const pollMs = Math.max(5000, config.pollMs ?? 10000);
    // Keep the listener's cold-start path free of the polling runtime. Load it
    // when the first scheduled cycle is due, after the immediate cycle.
    void inFlight.then(
      () => {
        if (stopped) return;
        firstPollTimer = setTimeout(() => {
          polling = import("./sidecar-polling.mjs").then(({ startPolling }) =>
            startPolling(
              () => (inFlight = cycle()),
              pollMs,
              () => stopped,
            ),
          );
          void polling
            .catch(() => {
              if (!stopped) store?.audit("worker.cycle", "bridge", "failed");
            })
            .catch(() => {});
        }, pollMs);
      },
      () => {},
    );
    return { address: () => (server?.address() as AddressInfo | null) ?? null, shutdown };
  } catch (error) {
    try {
      await shutdown();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "sidecar startup and cleanup failed", {
        cause: error,
      });
    }
    throw error;
  }
}
