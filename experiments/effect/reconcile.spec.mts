// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import {
  reconcilePromotion,
  type PromotionAttempt,
  type PromotionObservation,
  type PromotionReceipt,
} from "./reconcile.mts";

const identity = {
  repository: "example/kadenco",
  source: "a".repeat(40),
  version: "0.1.0-alpha.29",
  request_id: "00000000-0000-0000-0000-000000000001",
};
const attempt: PromotionAttempt = {
  identity,
  target: "synthetic-edge",
  workerVersion: "worker-v2",
  epoch: 6,
};
const receipt: PromotionReceipt = {
  source: identity.source,
  version: identity.version,
  worker_version: attempt.workerVersion,
  deployed_epoch: attempt.epoch,
  target: attempt.target,
  verified: true,
  pending: false,
};
const starting: PromotionObservation = {
  kind: "starting",
  identity,
  target: attempt.target,
  workerVersion: attempt.workerVersion,
  epoch: attempt.epoch,
};
const observed = { kind: "observed", identity, receipt } as const;
const budget = { attempts: 3, intervalMs: 0, timeoutMs: 1000 };

test("lost startup response reconciles with readback of the exact attempt and unchanged receipt", async () => {
  const values = [starting, observed];
  const result = await Effect.runPromise(
    reconcilePromotion(
      attempt,
      (requested) => {
        assert.deepEqual(requested, identity);
        return Effect.sync(() => {
          const next = values.shift();
          assert.ok(next);
          return next;
        });
      },
      budget,
    ),
  );
  assert.equal(values.length, 0);
  assert.deepEqual(result, { status: "verified", receipt });
  if (result.status === "verified") assert.equal(result.receipt, receipt);
});

test("the previous policy is pending and only the exact desired policy verifies", async () => {
  const operation = { ...attempt, configuredPolicy: { previous: "rev5", expected: "rev6" } };
  const before = { ...observed, configuredPolicyDigest: "rev5" };
  assert.deepEqual(
    await Effect.runPromise(reconcilePromotion(operation, () => Effect.succeed(before))),
    { status: "still_running", reason: "configured_policy_propagating" },
  );
  const values = [before, { ...observed, configuredPolicyDigest: "rev6" }];
  assert.deepEqual(
    await Effect.runPromise(
      reconcilePromotion(
        operation,
        () =>
          Effect.sync(() => {
            const next = values.shift();
            assert.ok(next);
            return next;
          }),
        budget,
      ),
    ),
    { status: "verified", receipt },
  );
  assert.equal(values.length, 0);
  assert.deepEqual(
    await Effect.runPromise(
      reconcilePromotion(operation, () =>
        Effect.succeed({
          ...observed,
          configuredPolicyDigest: "unrelated-policy",
        }),
      ),
    ),
    { status: "unknown", reason: "unexpected_configured_policy" },
  );
});

test("an explicit denial, a missing attempt, or a different release stops the read loop", async () => {
  const cases = [
    {
      evidence: { kind: "refused", identity, reason: "policy_denied" },
      result: { status: "refused", reason: "policy_denied" },
    },
    {
      evidence: { kind: "absent" },
      result: { status: "unknown", reason: "attempt_not_observed" },
    },
    {
      evidence: { ...observed, identity: { ...identity, request_id: "different-request" } },
      result: { status: "unknown", reason: "attempt_identity_mismatch" },
    },
    {
      evidence: { ...observed, receipt: { ...receipt, worker_version: "unexpected-worker" } },
      result: { status: "unknown", reason: "attempt_identity_mismatch" },
    },
  ] as const;
  for (const { evidence, result } of cases) {
    let probes = 0;
    const outcome = await Effect.runPromise(
      reconcilePromotion(
        attempt,
        () =>
          Effect.sync(() => {
            probes++;
            return evidence;
          }),
        budget,
      ),
    );
    assert.deepEqual(outcome, result);
    assert.equal(probes, 1);
  }
});

test("a previously retained receipt cannot be replaced or reconstructed from incomplete evidence", async () => {
  const retainedReceipt = { ...receipt, historicalField: "as-recorded" };
  const resumed = { ...attempt, retainedReceipt };
  assert.deepEqual(
    await Effect.runPromise(reconcilePromotion(resumed, () => Effect.succeed(starting))),
    { status: "unknown", reason: "receipt_missing" },
  );
  assert.deepEqual(
    await Effect.runPromise(reconcilePromotion(resumed, () => Effect.succeed(observed))),
    { status: "unknown", reason: "receipt_changed" },
  );
  const result = await Effect.runPromise(
    reconcilePromotion(resumed, () =>
      Effect.succeed({
        ...observed,
        receipt: { ...retainedReceipt },
      }),
    ),
  );
  assert.equal(result.status, "verified");
  if (result.status === "verified") assert.equal(result.receipt, retainedReceipt);
});

test("bounded readback preserves a known pending outcome and interrupts a hanging probe", async () => {
  let pendingProbes = 0;
  const result = await Effect.runPromise(
    reconcilePromotion(
      attempt,
      () =>
        Effect.sync(() => {
          pendingProbes++;
          return starting;
        }),
      budget,
    ),
  );
  assert.deepEqual(result, { status: "still_running", reason: "edge_starting" });
  assert.equal(pendingProbes, budget.attempts);

  let finalizers = 0;
  const timeout = await Effect.runPromise(
    reconcilePromotion(
      attempt,
      () =>
        Effect.never.pipe(
          Effect.ensuring(
            Effect.sync(() => {
              finalizers++;
            }),
          ),
        ),
      { ...budget, timeoutMs: 5 },
    ),
  );
  assert.deepEqual(timeout, { status: "unknown", reason: "probe_unavailable" });
  assert.equal(finalizers, 1);
});
