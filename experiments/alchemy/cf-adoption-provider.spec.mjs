// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from "node:assert/strict";
import { test } from "node:test";
import { Unowned } from "alchemy/AdoptPolicy";
import * as Provider from "alchemy/Provider";
import * as Effect from "effect/Effect";
import { AdoptedProbe, cfAdoptionProvider } from "./cf-adoption-provider.ts";

const identity = {
  accountId: "account",
  scriptName: "disposable",
  workerId: "worker",
  deploymentId: "deployment",
  versionId: "version",
  namespaceId: "namespace",
};

test("cf adoption recognizes an unowned Worker and rechecks the tracked identity", async () => {
  let reads = 0;
  const layer = cfAdoptionProvider(async (expected) => {
    reads++;
    return { ...expected };
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      const provider = yield* Provider.Provider(AdoptedProbe.Type);
      const unowned = yield* provider.read({ olds: identity });
      assert.ok(Unowned.is(unowned));
      assert.deepEqual(yield* provider.reconcile({ news: identity, output: identity }), identity);
      assert.equal(
        yield* provider.diff({ olds: identity, news: identity, output: identity }),
        undefined,
      );
      assert.equal(reads, 3);
      const create = yield* Effect.result(provider.reconcile({ news: identity }));
      const unrelated = yield* Effect.result(
        provider.read({
          olds: identity,
          output: { ...identity, namespaceId: "different" },
        }),
      );
      assert.equal(create._tag, "Failure");
      assert.equal(unrelated._tag, "Failure");
      assert.equal(reads, 3);
    }).pipe(Effect.provide(layer)),
  );
});
