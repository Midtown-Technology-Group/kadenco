// SPDX-License-Identifier: AGPL-3.0-or-later
import { fileURLToPath } from "node:url";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Stack } from "alchemy/Stack";
import { localState } from "alchemy/State";
import * as Effect from "effect/Effect";
import { initialRevision, probeClass, workerCompatibility, workerName } from "./stack-config.ts";

export default Alchemy.Stack(
  "KadencoAlchemyProof",
  { providers: Cloudflare.providers(), state: localState() },
  Effect.gen(function* () {
    const { stage } = yield* Stack;
    const scriptName = workerName(stage);
    yield* Cloudflare.Worker("FleetProbeWorker", {
      name: scriptName,
      main: fileURLToPath(new URL("./worker.ts", import.meta.url)),
      compatibility: workerCompatibility,
      workersDev: { enabled: false, previewsEnabled: false },
      env: {
        FLEETS: Cloudflare.DurableObject(probeClass),
        PROBE_REVISION: initialRevision,
      },
    });
    return { scriptName };
  }),
);
