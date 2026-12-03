# Kadenco Alchemy staging probe

This experiment declares one isolated Worker and a native SQLite Durable Object
using Alchemy v2. Its only HTTP surface is a synthetic proof that writes a nonce
and reads back the object's ID, nonce, and revision. The stack disables
`workers.dev` and preview URLs and declares no routes, domains, tunnels,
Access apps, external bindings, or credentials. Its state is local to the
experiment. It accepts only a disposable `proof-<12 lowercase hex digits>` stage.

Kadenco's existing [cf staging profile](../../packages/control-plane/cloudflare.config.ts)
uses a Worker with the SQLite `FleetState` class and a same-Worker `FLEETS`
binding. The [Worker](../../packages/control-plane/src/worker.ts) rejects requests
without a valid `AUTH_POLICY` and selects its DO with `FLEETS.getByName(config.fleet)`.
The Alchemy probe exercises the same Worker-to-native-DO boundary on synthetic
data. Production's Worker, namespace, policy, OAuth route, and tunnels remain
owned by their existing operator.

## Local verification

From the repository root, use the installed control-plane dependencies:

```sh
npm ci --ignore-scripts --prefix packages/control-plane
npm test --prefix experiments/alchemy
```

The test runs the bundled Worker in local workerd. It seeds SQLite, repeats the
write across runtime disposal, changes the visible revision, rolls the revision
back, and checks that the same object ID and row survive. A different stage must
have a different object ID and no row. The test removes its temporary store on
exit. This exercises no cloud provider, requires no Cloudflare account, and
does not establish Alchemy provider reconciliation or Cloudflare deployment
behavior.

To check the pinned Alchemy stack types:

```sh
npm ci --ignore-scripts --prefix experiments/alchemy
npm run check --prefix experiments/alchemy
```

Alchemy supports plain async Worker modules with native DO bindings. Keep the
local state layer for this experiment. Using `Cloudflare.state()` can bootstrap
a cloud Worker, Durable Object, and Secrets Store entries even during planning.
[Worker and binding reference](https://alchemy.run/cloudflare/compute/workers/)
· [Alchemy state store](https://alchemy.run/state-store/)

## Evidence for a separately authorized cloud rehearsal

The project-local Node CLI requires `@effect/platform-node` alongside
`alchemy`. Check the selected profile and run a plan with input disabled
before authorizing any apply:

```sh
npm exec -- alchemy --no-input profile show --profile SANDBOX
npm exec -- alchemy --no-input plan --profile SANDBOX --stage proof-0123456789ab alchemy.run.ts
```

Run from this directory and replace the example stage with a fresh stage.
Use an authenticated Cloudflare profile authorized for the target account.

1. Record the sandbox account, stage, computed script name, source/build digest,
   and operator. Independently check the script name is absent before the first
   apply. Use a dedicated local state directory and retain its state until
   independent cleanup readback.
2. Review the provider plan. It should create just the probe Worker and its
   SQLite class, with no external route. After apply, verify the script,
   `FLEETS` class and namespace ID, SQLite backend, no public URL, and no
   unexpected bindings. Read the test endpoint through a separately reviewed
   sandbox access path.
3. Seed one synthetic row. Repeat the identical apply and require no create,
   update, replace, or delete. Compare live Worker/version metadata and namespace
   ID as well as the provider plan. The nonce and object ID must still match.
4. Change only `PROBE_REVISION` to `v2` and apply. Wait for the DO's live response
   to report the new revision before asserting the object ID and nonce match.
   Roll back the Worker revision and repeat the read. This rollback exercises
   code only. Production schema changes require their own restore qualification.
5. Review a destroy plan scoped to the exact disposable stack and stage.
   After destroy, independently verify the script and namespace are gone and
   there are no retained routes or probe resources. Keep the evidence with the
   intended target, actions, and readback.

Keep production adoption out of this rehearsal. Alchemy documents adoption of
existing named Worker namespaces through declarative exports, but preserving
Kadenco's live namespace, fleet name, audit receipts, release bindings, and
credential custody is a separate acceptance decision.
[Alchemy DO adoption](https://alchemy.run/cloudflare/compute/durable-objects/#adopt-a-worker-deployed-by-wrangler)
· [Cloudflare DO code updates](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/)

## Cloudflare CLI comparison

A disposable Worker deployed with the existing authenticated `cf` CLI can
establish a provider baseline before an Alchemy adoption rehearsal. Use the
same SQLite export and same-Worker binding in a separate build directory.
Disable public URLs, preview URLs, and route bindings. A bounded scheduled
probe can seed synthetic state and emit readback evidence without opening an
HTTP ingress. Record the deployed version, exact namespace ID, synthetic row,
upgrade and rollback observations, and independent cleanup readback.

A `cf` deployment tests Cloudflare behavior. Alchemy's plan convergence needs
its own evidence.

The Midtown rehearsal on December 3, 2026 used `cf` to deploy
`kadenco-cf-proof-43a69deb457c`. Cloudflare reported `use_sqlite: true` for
the namespace. A scheduled invocation seeded the row on v1, v2 read it
without writing, and the rolled-back v1 invocation reported the same object
ID and row value. The namespace ID was stable across both deployed versions.
Independent inventory reads confirmed both the Worker and its namespace were
absent after cleanup.
