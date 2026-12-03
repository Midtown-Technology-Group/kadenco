// SPDX-License-Identifier: AGPL-3.0-or-later
import { DatabaseSync } from "node:sqlite";
import { compareDeployProbe, type Ledger, type Probe } from "./shadow.mts";
import type { PromotionAttempt } from "./reconcile.mts";

type Deployment = Pick<PromotionAttempt, "target" | "workerVersion" | "epoch">;

/** Read the coordinator's committed row without claiming the release owner. */
export async function inspectDeployment(
  path: string,
  identity: PromotionAttempt["identity"],
  expected: Deployment,
  probe: Probe,
  policy?: Parameters<typeof compareDeployProbe>[3],
) {
  const db = new DatabaseSync(path, { readOnly: true });
  let ledger: Ledger;
  try {
    const row = db.prepare("SELECT value FROM release_state WHERE id=1").get();
    if (typeof row?.value !== "string") throw Error("release_state_missing");
    const state = JSON.parse(row.value);
    if (
      state?.schema !== 1 ||
      state.identity?.repository !== identity.repository ||
      state.identity?.source !== identity.source ||
      state.identity?.version !== identity.version ||
      state.identity?.request_id !== identity.request_id ||
      !(state.pending === null || typeof state.pending === "string") ||
      !state.phases ||
      typeof state.phases !== "object" ||
      Array.isArray(state.phases)
    )
      throw Error("release_snapshot_mismatch");
    ledger = { identity, pending: state.pending, phases: state.phases };
  } finally {
    db.close();
  }
  return compareDeployProbe(ledger, expected, probe, policy);
}
