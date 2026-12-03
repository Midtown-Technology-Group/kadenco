// SPDX-License-Identifier: AGPL-3.0-or-later
export const workerCompatibility = {
  date: "2026-10-30",
  flags: ["nodejs_compat"],
};

export const probeClass = "FleetProbe";
export const probeObject = "synthetic-fleet";
export const initialRevision = "v1";

export function workerName(stage: string): string {
  if (!/^proof-[a-f0-9]{12}$/.test(stage)) throw Error("expected_disposable_proof_stage");
  return `kadenco-alchemy-${stage}`;
}
