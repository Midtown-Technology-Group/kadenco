# Effect promotion reconciliation

This experiment models readback of an already-issued Kadenco promotion with
Effect 4.2.0. It accepts the existing release identity, expected Worker version,
edge target, epoch, and any previously retained promotion receipt. Its only
operator dependency is an injected read function.

The reconciler returns one of four outcomes:

- `still_running` for the same startup attempt or exact predecessor policy
  during propagation. It can keep reading this attempt within the caller's
  attempt count, interval, and per-probe timeout. Exhausting that budget leaves
  the last observed pending outcome intact.
- `verified` for a matching operator receipt and, when requested, the exact
  configured policy digest. A previously retained receipt is returned as-is.
- `refused` for a definitive refusal attributed to the same release request.
- `unknown` when readback is unavailable or cannot be tied to the expected
  attempt and evidence. Missing evidence cannot authorize a new dispatch.

An integration can translate the existing release metadata and operator
`inspect` response into `PromotionObservation` and surface the result before
any existing coordinator resumes. The ledger still owns immutable receipts,
exclusive ownership, and the pending write marker. The adapter must establish
readback provenance, including the release request ID and exact active Worker
version. If that evidence is unavailable, it must report the observation as
absent or unavailable. The prototype does not change the production release
entry point, ledger, or custody scripts.

From the repository root with installed development dependencies:

```sh
npm --prefix experiments/effect ci --ignore-scripts
npm --prefix experiments/effect test
npm --prefix experiments/effect run typecheck
```

The tests model an interrupted edge startup, policy propagation, identity drift,
receipt preservation, denial, and an interrupted read using synthetic evidence.
