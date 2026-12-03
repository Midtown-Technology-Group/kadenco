// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Alchemy from "alchemy";
import { retain } from "alchemy/RemovalPolicy";
import { Stack } from "alchemy/Stack";
import { localState } from "alchemy/State";
import * as Effect from "effect/Effect";
import { AdoptedProbe, cfAdoptionProvider } from "./cf-adoption-provider.ts";
import { readCfProbe } from "./cf-adoption-reader.ts";
import { workerName } from "./stack-config.ts";

function requiredId(name: string, pattern: RegExp) {
  const value = process.env[name];
  if (!value || !pattern.test(value)) throw Error(`expected_${name.toLowerCase()}`);
  return value;
}

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const id = /^[a-f0-9]{32}$/;

export default Alchemy.Stack(
  "KadencoCfAdoptionProof",
  { providers: cfAdoptionProvider(readCfProbe), state: localState() },
  Effect.gen(function* () {
    const { stage } = yield* Stack;
    const probe = yield* AdoptedProbe("ExistingFleetProbe", {
      accountId: requiredId("KADENCO_CF_ACCOUNT_ID", id),
      scriptName: workerName(stage),
      workerId: requiredId("KADENCO_CF_WORKER_ID", id),
      deploymentId: requiredId("KADENCO_CF_DEPLOYMENT_ID", uuid),
      versionId: requiredId("KADENCO_CF_VERSION_ID", uuid),
      namespaceId: requiredId("KADENCO_CF_NAMESPACE_ID", id),
    }).pipe(retain());
    return {
      scriptName: probe.scriptName,
      versionId: probe.versionId,
      namespaceId: probe.namespaceId,
    };
  }),
);
