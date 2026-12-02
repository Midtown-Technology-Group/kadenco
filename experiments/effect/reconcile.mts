// SPDX-License-Identifier: AGPL-3.0-or-later
import { isDeepStrictEqual } from "node:util";
import { Effect, Option } from "effect";

export type ReleaseIdentity = Readonly<{
  repository: string;
  source: string;
  version: string;
  request_id: string;
}>;

export type PromotionReceipt = Readonly<{
  source: string;
  version: string;
  worker_version: string;
  deployed_epoch: number;
  target: string;
  verified: true;
  pending: false;
}>;

export type PromotionAttempt = Readonly<{
  identity: ReleaseIdentity;
  target: string;
  workerVersion: string;
  epoch: number;
  retainedReceipt?: PromotionReceipt;
  configuredPolicy?: Readonly<{ previous: string; expected: string }>;
}>;

type PendingReason = "edge_starting" | "configured_policy_propagating";
type RefusalReason = "policy_denied" | "verification_refused";
type UnknownReason =
  | "attempt_not_observed"
  | "attempt_identity_mismatch"
  | "receipt_missing"
  | "receipt_changed"
  | "unexpected_configured_policy"
  | "probe_unavailable"
  | "invalid_probe_budget";

export type PromotionObservation =
  | { kind: "absent" }
  | {
      kind: "starting";
      identity: ReleaseIdentity;
      target: string;
      workerVersion: string;
      epoch: number;
    }
  | { kind: "refused"; identity: ReleaseIdentity; reason: RefusalReason }
  | {
      kind: "observed";
      identity: ReleaseIdentity;
      receipt: PromotionReceipt;
      configuredPolicyDigest?: string;
    };

export type PromotionOutcome =
  | { status: "still_running"; reason: PendingReason }
  | { status: "verified"; receipt: PromotionReceipt }
  | { status: "refused"; reason: RefusalReason }
  | { status: "unknown"; reason: UnknownReason };

export type ReadPromotion = (
  identity: ReleaseIdentity,
) => Effect.Effect<PromotionObservation, "probe_unavailable">;

function classify(attempt: PromotionAttempt, observation: PromotionObservation): PromotionOutcome {
  if (observation.kind === "absent")
    return {
      status: "unknown",
      reason: attempt.retainedReceipt ? "receipt_missing" : "attempt_not_observed",
    };

  if (!isDeepStrictEqual(observation.identity, attempt.identity))
    return { status: "unknown", reason: "attempt_identity_mismatch" };

  if (observation.kind === "refused") {
    if (attempt.retainedReceipt) return { status: "unknown", reason: "receipt_missing" };
    return { status: "refused", reason: observation.reason };
  }

  if (observation.kind === "starting") {
    if (
      observation.target !== attempt.target ||
      observation.workerVersion !== attempt.workerVersion ||
      observation.epoch !== attempt.epoch
    )
      return { status: "unknown", reason: "attempt_identity_mismatch" };
    if (attempt.retainedReceipt) return { status: "unknown", reason: "receipt_missing" };
    return { status: "still_running", reason: "edge_starting" };
  }

  const { receipt } = observation;
  if (
    receipt.source !== attempt.identity.source ||
    receipt.version !== attempt.identity.version ||
    receipt.target !== attempt.target ||
    receipt.worker_version !== attempt.workerVersion ||
    receipt.deployed_epoch !== attempt.epoch ||
    receipt.verified !== true ||
    receipt.pending !== false
  )
    return { status: "unknown", reason: "attempt_identity_mismatch" };

  if (attempt.retainedReceipt && !isDeepStrictEqual(attempt.retainedReceipt, receipt))
    return { status: "unknown", reason: "receipt_changed" };

  const policy = attempt.configuredPolicy;
  if (policy && observation.configuredPolicyDigest !== policy.expected) {
    return observation.configuredPolicyDigest === policy.previous
      ? { status: "still_running", reason: "configured_policy_propagating" }
      : { status: "unknown", reason: "unexpected_configured_policy" };
  }

  return { status: "verified", receipt: attempt.retainedReceipt ?? receipt };
}

type ProbeBudget = Readonly<{ attempts: number; intervalMs: number; timeoutMs: number }>;

/** Re-read only the same attempt while it is known to be progressing.
 * A lost, denied, or mismatched observation never starts an operation. */
export function reconcilePromotion(
  attempt: PromotionAttempt,
  readPromotion: ReadPromotion,
  budget: ProbeBudget = { attempts: 1, intervalMs: 1000, timeoutMs: 5000 },
): Effect.Effect<PromotionOutcome> {
  const { attempts, intervalMs, timeoutMs } = budget;
  if (
    !Number.isSafeInteger(attempts) ||
    attempts < 1 ||
    attempts > 120 ||
    !Number.isSafeInteger(intervalMs) ||
    intervalMs < 0 ||
    intervalMs > 60000 ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 60000
  )
    return Effect.succeed({ status: "unknown", reason: "invalid_probe_budget" });

  const observe = Effect.suspend(() => readPromotion(attempt.identity)).pipe(
    Effect.timeoutOption(timeoutMs),
    Effect.map((observation): PromotionOutcome =>
      Option.isSome(observation)
        ? classify(attempt, observation.value)
        : { status: "unknown", reason: "probe_unavailable" },
    ),
    Effect.catch(() => Effect.succeed({ status: "unknown", reason: "probe_unavailable" } as const)),
  );
  return Effect.gen(function* () {
    let result = yield* observe;
    for (let count = 1; result.status === "still_running" && count < attempts; count++) {
      yield* Effect.sleep(intervalMs);
      result = yield* observe;
    }
    return result;
  });
}
