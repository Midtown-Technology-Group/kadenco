// SPDX-License-Identifier: AGPL-3.0-or-later
import { Effect } from "effect";
import { isDeepStrictEqual } from "node:util";
import {
  reconcilePromotion,
  type PromotionAttempt,
  type PromotionOutcome,
  type PromotionReceipt,
  type ReleaseIdentity,
} from "./reconcile.mts";

export type Ledger = Readonly<{
  identity: ReleaseIdentity;
  pending: string | null;
  phases: Readonly<{ deploy?: PromotionReceipt }>;
}>;

export type Probe = { done: true; receipt: PromotionReceipt } | { pending: true } | { done: false };

/** Compare a captured deploy probe before the coordinator changes its SQLite row.
 * Only the existing coordinator can record a receipt or authorize an apply. */
export async function compareDeployProbe(
  ledger: Ledger,
  expected: Pick<PromotionAttempt, "target" | "workerVersion" | "epoch">,
  probe: Probe,
  policy?: Readonly<{ previous: string; expected: string; observed: string | undefined }>,
): Promise<{
  coordinator: "verified" | "still_running" | "unknown" | "ready_to_apply";
  shadow: PromotionOutcome;
}> {
  const attempt = {
    identity: ledger.identity,
    retainedReceipt: ledger.phases.deploy,
    configuredPolicy: policy,
    ...expected,
  };
  const receipt = ledger.phases.deploy;
  let coordinator: Awaited<ReturnType<typeof compareDeployProbe>>["coordinator"];
  if ("done" in probe && probe.done) {
    coordinator = receipt && !isDeepStrictEqual(receipt, probe.receipt) ? "unknown" : "verified";
  } else if (receipt || (ledger.pending && ledger.pending !== "deploy")) {
    coordinator = "unknown";
  } else if ("pending" in probe) {
    coordinator = "still_running";
  } else {
    coordinator = ledger.pending ? "unknown" : "ready_to_apply";
  }
  const shadow = await Effect.runPromise(
    reconcilePromotion(attempt, (identity) => {
      if ("done" in probe && probe.done)
        return Effect.succeed({
          kind: "observed",
          receipt: probe.receipt,
          identity,
          configuredPolicyDigest: policy?.observed,
        });
      if ("pending" in probe) return Effect.succeed({ kind: "starting", identity, ...expected });
      return Effect.succeed({ kind: "absent" });
    }),
  );
  return { coordinator, shadow };
}
