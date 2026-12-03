# Kadenco TypeScript rewrite

Replace Kadenco's implementation in slices while keeping the MCP and T3
behavior that existing clients depend on. The first integration target is an
isolated installation that can run the current acceptance suite and recover
from interrupted operations. Production migration is a separate decision.

The reference implementation for this round is `435fc4f`, released as
`0.1.0-alpha.29`. Use the existing tests as a behavioral reference as the new
implementation takes over each slice.

Use typed inputs, outputs, and error cases at the service boundaries agents
call. Give each externally visible operation a stable identity and enough
structured evidence to distinguish accepted, pending, failed, and completed
work without inspecting implementation logs.

## First workstreams

| Workstream                   | First deliverable                                                                                   | Evidence to advance                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Effect runtime               | Release and promotion reconciliation with explicit pending, verified, refused, and unknown outcomes | Lost dispatch response, interrupted startup, delayed policy adoption, no repeated mutation       |
| Alchemy infrastructure       | Disposable Worker and SQLite Durable Object stack                                                   | Create, second apply with no changes, upgrade with retained data, and teardown in isolation      |
| Collaboration UI exploration | Typed model for one guest-collaboration journey                                                     | Revisit if a guest workflow needs capabilities beyond T3's native sharing                        |
| Compatibility                | Record invariants and map them to existing checks                                                   | Canonical tests for MCP, owner isolation, native receipts, durable events, recovery, and release |

Effect and Alchemy can advance independently with the compatibility review.
T3's native Share with Guest runs through Midtown's custom Cloudflare tunnels.
Keep the collaboration prototype available for exploration. The core rewrite
can integrate and ship without a frontend decision.

The [Effect reconciler](effect/README.md) uses Effect 4.2.0 and a read-only
port for the existing release observation. The [Alchemy stack](alchemy/README.md)
uses the same Effect release and exercises persistence in local workerd.
Cloudflare provisioning and adoption need a separate disposable-stack run.
The [guest UI](foldkit/README.md) uses an Effect UI preview because Foldkit's
maintainers now recommend it for new frontends. Its data comes from fixtures.

The Effect shadow test now runs both implementations against the same SQLite
release ledger and captured deployment probes. It checks resume after a lost
response, pending startup, missing and changed evidence, and completion.
The shadow also distinguishes delayed policy adoption from edge readiness when
an independent policy readback is supplied. The release command still owns all
writes. Its reconciliation now runs on Effect with the same SQLite ledger,
release identity, observation ports, and receipt format. The sidecar shutdown
also uses Effect to close listeners, drain any in-flight cycle, and release its
resources in order. Live operator and sidecar qualification remain rollout
steps.

## Compatibility requirements

- Keep MCP tool names, visibility, request and result shapes, OAuth owner
  isolation, and subscription verification compatible with Eddie and Prometheus.
- Keep durable command and creation receipts tied to the original owner,
  request, target, and native outcome. Reconcile unknown submissions against
  those receipts. A webhook redelivery must never replay a native command.
- Verify restart behavior and concurrent lease fencing with the actual SQLite
  Durable Object runtime and separate native attempt journal. Test upgrades
  against retained data as well as fresh state.
- Keep existing release provenance, secret checks, and independent readiness
  verification in scope for the rewrite. An infrastructure apply is one step
  in release reconciliation. Read back the active Worker, the Durable Object's
  adopted state, and the edge's readiness independently.
- Preserve the existing collaboration routes and authorization outcomes in the
  test fixtures. The UI can request actions through those routes. Authority
  stays on the server.

## Decisions before integration

1. Select compatible Effect and Alchemy versions from the
   prototype lockfiles. Record build targets and bundle or startup differences.
2. Choose the first production-shaped adapter seam. Prefer the one that can
   run the current acceptance checks without changes to the persisted schema.
3. Qualify replacement and rollback on the isolated stack. Rehearse adoption
   against a disposable Worker deployed first by the current `cf` profile.
   Verify namespace ID, class name, storage backend, instance identity, and
   the ability to roll the Worker back using a previously qualified artifact.

## Baseline

On the reference commit, the release coordinator, MCP bridge, and collaboration
suite passed 53 tests with no skips.

```sh
npm run build
node --test test/release-command.test.mjs test/bridge.test.mjs test/collaboration.test.mjs
```
