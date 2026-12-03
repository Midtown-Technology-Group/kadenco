// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Result from "effect/Result";

/** Wait between completed cycles. Interrupt the sleep on shutdown and drain
 * any cycle already running, which may own a native operation receipt. */
export function startPolling(
  cycle: () => Promise<void>,
  intervalMs: number,
  isStopped: () => boolean,
): () => Promise<void> {
  const runCycle = Effect.uninterruptible(
    Effect.result(Effect.tryPromise({ try: () => cycle(), catch: (error) => error })),
  );
  const fiber = Effect.runFork(
    Effect.gen(function* () {
      while (!isStopped()) {
        if (Result.isFailure(yield* runCycle)) return;
        yield* Effect.sleep(intervalMs);
      }
    }),
  );
  return () => Effect.runPromise(Fiber.interrupt(fiber));
}
