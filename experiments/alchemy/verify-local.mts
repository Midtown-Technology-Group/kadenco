// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { initialRevision, probeClass, workerCompatibility, workerName } from "./stack-config.ts";

const require = createRequire(
  new URL("../../packages/control-plane/package.json", import.meta.url),
);
const { build } = require("esbuild");
const { Miniflare, convertV4MiniflareOptions } = require("miniflare");

for (const stage of ["production", "staging", "dev", "proof-../other", "proof-0123456789AB"]) {
  assert.throws(() => workerName(stage), /expected_disposable_proof_stage/);
}

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL("./worker.ts", import.meta.url))],
  bundle: true,
  external: ["cloudflare:workers"],
  format: "esm",
  write: false,
});
const persist = await mkdtemp(join(tmpdir(), "kadenco-alchemy-proof-"));

async function runProof(stage: string, revision: string, method: "GET" | "PUT") {
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      name: workerName(stage),
      modules: true,
      script: outputFiles[0].text,
      compatibilityDate: workerCompatibility.date,
      compatibilityFlags: workerCompatibility.flags,
      durableObjects: { FLEETS: { className: probeClass, useSQLite: true } },
      resourcePersistencePath: persist,
      bindings: { PROBE_REVISION: revision },
    }),
  );
  try {
    const invalid = await runtime.dispatchFetch("http://localhost/mcp", { method: "POST" });
    assert.equal(invalid.status, 404);
    const response = await runtime.dispatchFetch("http://localhost/proof", { method });
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()) as { id: string; nonce: string | null; revision: string };
  } finally {
    await runtime.dispose();
  }
}

const stage = "proof-0123456789ab";
try {
  const seeded = await runProof(stage, initialRevision, "PUT");
  assert.match(seeded.nonce ?? "", /^[a-f0-9-]{36}$/);
  assert.equal(seeded.revision, initialRevision);
  assert.deepEqual(await runProof(stage, initialRevision, "PUT"), seeded);
  assert.deepEqual(await runProof(stage, "v2", "GET"), { ...seeded, revision: "v2" });
  assert.deepEqual(await runProof(stage, initialRevision, "GET"), seeded);
  const other = await runProof("proof-0123456789ac", initialRevision, "GET");
  assert.notEqual(other.id, seeded.id);
  assert.equal(other.nonce, null);
} finally {
  await rm(persist, { force: true, recursive: true });
}
console.log(
  "Alchemy probe: SQL row and object ID survive update and rollback; stages are isolated.",
);
