// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ReleaseState, advanceRelease } from "../../scripts/release-state.mjs";
import { compareDeployProbe } from "./shadow.mts";
import { inspectDeployment } from "./read-ledger.mts";

test("shadow sees the same deploy observations and SQLite receipts across restart", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "kadenco-shadow-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const identity = {
    repository: "fixture/kadenco",
    source: "a".repeat(40),
    version: "0.1.0-alpha.29",
    request_id: "00000000-0000-4000-8000-000000000001",
  };
  const expected = { target: "fixture-edge", workerVersion: "worker-1", epoch: 6 };
  const receipt = {
    source: identity.source,
    version: identity.version,
    target: expected.target,
    worker_version: expected.workerVersion,
    deployed_epoch: expected.epoch,
    verified: true,
    pending: false,
  };
  const path = join(dir, "release.db");
  let deployment = { done: false };
  let writes = 0;
  const results = [];
  async function run() {
    const state = new ReleaseState(path, identity);
    try {
      const result = await advanceRelease(
        state,
        {
          preflight: async () => {},
          findRun: async () => ({ done: true, receipt: { id: 1 } }),
          build: async () => ({ status: "completed", conclusion: "success" }),
          qualify: async () => ({ files: {} }),
          probe: async (stage) => {
            if (stage !== "deploy") return { done: true, receipt: { stage } };
            const before = structuredClone(state.value);
            results.push(await inspectDeployment(path, identity, expected, deployment));
            assert.deepEqual(state.value, before);
            return deployment;
          },
          apply: async (stage) => {
            assert.equal(stage, "deploy");
            writes++;
            deployment = { pending: true };
            throw Error("lost response after starting");
          },
        },
        true,
      );
      return { result, ledger: structuredClone(state.value) };
    } finally {
      state.close();
    }
  }
  await assert.rejects(run(), /lost response/);
  assert.equal((await run()).result.stage, "deploy");
  deployment = { done: false };
  await assert.rejects(run(), /release_outcome_unknown:deploy/);
  deployment = { done: true, receipt };
  const completed = await run();
  assert.equal(completed.result.state, "deployed");
  assert.deepEqual(completed.ledger.phases.deploy, receipt);
  assert.equal(completed.ledger.pending, null);
  await assert.rejects(
    inspectDeployment(path, { ...identity, source: "b".repeat(40) }, expected, deployment),
    /release_snapshot_mismatch/,
  );
  assert.equal((await run()).result.state, "deployed");
  deployment = { done: true, receipt: { ...receipt, worker_version: "other-worker" } };
  await assert.rejects(run(), /release_receipt_changed:deploy/);
  assert.equal(writes, 1);
  assert.deepEqual(
    results.map(({ coordinator, shadow }) => [coordinator, shadow.status]),
    [
      ["ready_to_apply", "unknown"],
      ["still_running", "still_running"],
      ["unknown", "unknown"],
      ["verified", "verified"],
      ["verified", "verified"],
      ["unknown", "unknown"],
    ],
  );
  const probe = { done: true, receipt };
  const priorPolicy = await compareDeployProbe(completed.ledger, expected, probe, {
    previous: "old",
    expected: "new",
    observed: "old",
  });
  assert.equal(priorPolicy.coordinator, "verified");
  assert.deepEqual(priorPolicy.shadow, {
    status: "still_running",
    reason: "configured_policy_propagating",
  });
  const adopted = await compareDeployProbe(completed.ledger, expected, probe, {
    previous: "old",
    expected: "new",
    observed: "new",
  });
  assert.deepEqual(adopted.shadow, { status: "verified", receipt });
});
