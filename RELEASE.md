# Releases and versioning

Kadenco releases independently of T3 Code. Package SemVer identifies the shipped
sidecar; `backend_version: 0.11.0` identifies the compatibility contract and is
not a package release counter. A commit, green PR, tag, downloadable artifact,
selected runtime and verified live result are separate evidence stages.

## Cadence

- Merge focused changes as their gates pass. Do not release for every PR.
- While alpha, cut one numbered prerelease per coherent, deployable batch with
  an observable acceptance result. Review unreleased changes weekly when work
  is active; this is a maintainer checkpoint, not a new scheduled worker.
- Ship a qualified security or availability fix promptly rather than waiting
  for that checkpoint. Preserve all normal checks and source attribution.
- Never deploy changed package bytes under a previously shipped version.
  Increment `0.1.0-alpha.N` for compatible iterations in this alpha series;
  use a new minor series for incompatible pre-1.0 contracts, with migration
  notes. Stable compatible fixes/features use patch/minor respectively;
  incompatible stable contracts require a major bump.
- Move to beta when supported installation, update and rollback paths are
  repeatable. Stable 1.0 requires documented compatibility and end-to-end
  qualification of the supported read/event/acknowledgement paths. Do not use
  a stability label to hide unresolved visibility or delivery limitations.

`0.1.0-beta.1` is the next candidate for the existing authenticated Cloudflare
SQLite control plane with one managed Windows edge. Beta qualification covers
read/results, durable event receipts, the passive inbox, and separately authorized
native commands. It excludes always-on PVE/laptop-loss acceptance, real guest
enrollment and automatic goalkeeper continuation. An alpha13 live recovery drill
is evidence for that implementation, not proof of a new beta deployment.
Promotion remains gated on sustained read/event availability. The current alpha
has exhibited lease-loss restarts and an unclassified startup failure during a
recovery drill; an automatic restart is recovery evidence, not a resolved cause.
Use the structured lease and bounded supervisor diagnostics to classify a
recurrence before declaring this qualification passed.

## Resumable maintainer command

Use a clean checkout at the exact merged source and an operator-owned state
directory outside the checkout. The directory contains a nonsecret plan:

```json
{
  "identity": {
    "repository": "OWNER/kadenco",
    "source": "EXACT_MERGED_40_CHARACTER_SHA",
    "version": "0.1.0-beta.1",
    "request_id": "ONE_STABLE_UUID"
  },
  "operatorRuntimeDirectory": "C:/Ops/kadenco"
}
```

Install the locked coordinator dependencies with `npm ci --ignore-scripts`,
then run `node scripts/release.mjs ABSOLUTE_PLAN_JSON --apply --deploy`.
Omit `--deploy` to stop at publication. The command uses the existing authenticated
GitHub CLI. It never logs in, reads tokens, changes review gates or merges PRs.
The source must belong to protected main history and match the checked-out version.
One stable workflow dispatch marker identifies the build. If a build is pending,
the command returns `waiting`; use the harness's supported observation mechanism,
then invoke the same command again. It has no background monitor or polling loop.

The SQLite release ledger stores identity, exclusive process ownership, pending
effect and immutable phase receipts. A process crash releases OS process identity;
the next owner reconciles the pending remote effect before advancing. Missing or
ambiguous evidence remains a hold, never permission to dispatch again. Per-asset
receipts let an interrupted upload continue without replacing existing bytes.
Artifact hashes are revalidated on resume. An incomplete local extraction refuses
qualification and must be inspected; it is not silently overwritten.

Deployment calls only the existing, separately qualified private Windows operator
`central-promote-release.candidate.ps1` in the bound runtime directory. Its receipt
must match the exact source/version and retain current central state. No credentials,
account bindings, private controller or production setup are shipped in this repo.
An unconfigured operator refuses deployment. Initial provisioning, new access and
authority changes remain separate decisions.

## Recovery maintenance

Lease TTL compatibility: an edge trusts the lease TTL its Worker reports. Never
restore a Worker that grants a shorter lease (for example alpha.18's 30 s after
alpha.19's 120 s) while an edge that trusts the longer TTL is running: stop the
edge first, then restore the Worker, then start the matching edge.

A killed or crashed edge holds the central lease until its TTL runs out, so its
successor waits up to 120 s (alpha.19) before it binds and reports healthy; its
claim retry window is 150 s. Rollout prerequisite for alpha.19 and later: the
supervisor's adapter readiness wait and any promotion readiness wait must be at
least 180 s (150 s retry window, an in-flight claim with its 8 s deadline, and
startup and polling margin). Shorter waits turn a normal promotion into a
startup timeout and an extra restart.

Between the Worker and edge steps of an alpha.19 rollout, an alpha.18 edge
renews 120 s rows but retries a startup claim for only 45 s; keep that window
short. After rolling the Worker back, a 120 s row written before the rollback
can outlive the stopped edge: wait 120 s after stopping it before starting an
older edge, or expect its first startup attempt to time out.

Before stopping the managed edge, retain its exact task definition and pause its
automatic revival. Verify exact process ancestry/creation identity and closed
ingress before capture. Checkpoints and native attempt journals are separate:
never replace the attempt journal to recover availability. A changed epoch requires
rehydration of the projection from current central state, retaining any old cache
and uncommitted observations for reconciliation. Do not replay native effects.

Capture and resume each use one stable cycle identity and an authenticated current
snapshot. Reconcile a failed response using that same receipt and watermark.
Restore the exact task definition and verify health, tunnel readiness, subscriptions
and new scan completeness. The one-time recovery principal is not a release token;
normal source promotion must not renew it or depend on its continued validity.

Supervisor failures report static reasons, standard error codes and a fingerprint;
unknown exception text and private input never enter logs. A fingerprint alone is
not a diagnosis. The deployed control-plane `status.release_version` distinguishes
Worker publication from actual Durable Object code adoption.

## Prepare and qualify

1. In a focused PR update `package.json`, both root versions in the lockfile,
   the changelog and current-version documentation together. Run
   `npm run release:check` (optionally append the intended `v...` tag). CI runs
   this read-only check; a matching version is necessary, not release approval.
2. Pass existing compiler/lint/test/audit/browser requirements and exact-head
   repository gates. Review the assembled candidate, including security and
   compatibility changes, rather than relying only on individual PR results.
3. Merge through protected main. Read back the merged commit and verify its
   tree against the qualified candidate. Prepare the tag only on that commit.
   For a resumed release, reuse a tag only after verifying its resolved commit
   and tagged package version. Abort on a local/remote mismatch; never move or
   force-push a published tag.
4. Build release artifacts in clean CI with pinned dependencies and
   `npm ci --ignore-scripts`. Build with the pinned compiler, then smoke-test
   the actual packaged output after extraction into a clean directory with
   production dependencies only. Confirm package version, sidecar import and
   synthetic startup/shutdown; compilation alone is insufficient. Include
   compiled output, declarations, license/notices, dependency inventory/SBOM,
   checksums, changelog and source/build identity. Exclude machine-local state,
   credentials, private operator adapters and development dependencies.
5. Publish an alpha/beta/rc as a GitHub prerelease. Never overwrite an attached
   artifact: compare its checksum on resume, reuse identical bytes, and stop on
   a mismatch. Reconcile an uncertain publication/dispatch response before
   retrying; no duplicate workflow dispatch or release on guessed failure.

The `Release artifact` workflow builds the matching compiled central edge and
production Worker before packaging. The extracted production-only package smoke
test imports the central runtime and checks the supervisor's fail-closed startup.
The separate control-plane tarball contains cf Build Output Specification files
for prebuilt promotion. Both tarballs share BUILD source/run identity and
SHA256SUMS; do not mix a Worker from another run with an edge package.
The Worker build records `WORKER-BUILD.json` with its source, version, clean-state
flag and every output-file hash. Packaging and prebuilt promotion must verify it
with the shipped `scripts/worker-provenance.mjs`; stale, missing, modified and
unrecorded output refuses promotion even if a separate edge build is current.

The `Release artifact` workflow builds and smoke-tests packages on PRs, and can
be dispatched on protected main after merge. It has read-only repository
permissions and uploads one artifact set per exact SHA/attempt. The package
includes an npm shrinkwrap for production-only, install-script-free installation.
`BUILD.json`, the CycloneDX production SBOM and `SHA256SUMS` accompany the tarball.
PR artifacts qualify packaging only; publish the artifact built from the merged
main commit. Download it by exact run ID, verify all checksums and BUILD source,
then create an immutable `v<version>` tag at that source and a GitHub prerelease
with those exact files. Reconcile existing tag/release/assets before publication;
never replace an asset or move a tag. This uses the existing maintainer GitHub
connection; the workflow receives no publishing token or production secrets.
For main dispatches a separate `attest` job, after packaging, signs SLSA build
provenance for both tarballs with GitHub's OIDC identity (`id-token` and
`attestations` write only in that job). A failed attestation fails the run, so
the release command never publishes an unattested build. Fleet members install
a published release automatically only with that attestation
([fleet updates](docs/fleet-update.md)): publishing a release ships the caller
to the fleet within about an hour (a Windows member whose owner is signed out
updates at the next sign-in).

Run `node scripts/package-release.mjs` only in a clean Linux checkout after the
pinned build. It refuses a dirty checkout or an existing output directory. Its
smoke test imports the extracted package and starts/stops a loopback sidecar
with a synthetic backend, no sessions and no execution authority. This is
artifact lifecycle evidence, not real fleet or colleague acceptance. The package
remains private to prevent accidental npm publication.

## Deploy, observe and resume

Promote the same verified artifact, not a workstation rebuild. Keep a release
record containing version, tag, merged source SHA, artifact SHA256, producing
workflow/run/attempt, environment, previous release and rollback snapshot.
Check active deployment and permissions read-only first. Stage and qualify the
existing private supervisor/bootstrap integration separately; it is not part of
the public package. Preserve state, credentials, grants, callback identity and
subscriptions. Cut over through the existing owned supervisor procedure.

Wait for actual health/readiness before an MCP readback. Verify tool discovery,
existing caller bindings, retained subscription identities and coverage. A
webhook HTTP acknowledgement is not agent acknowledgement or task execution.
Record untested paths explicitly; use an organic delivery for live acknowledgement
proof instead of creating a new task merely for a release. Keep sustained worker
latency evidence separate from immediate startup readiness.

Resume from retained evidence after interruption. Before each mutation reconcile
its exact tag, workflow, artifact or deployment state; log timestamped stage
transitions without secrets. Use the existing T3 PR watcher for pending gates,
not a polling loop. Roll back to the previous verified source/artifact through
the existing supervisor procedure while preserving current durable state and
receipts. Recheck health, caller discovery and subscriptions after rollback.
Do not restore old state over new receipts or blindly resend uncertain work.

## Source of the process

Adapted from halocli's [release checklist](https://github.com/Midtown-Technology-Group/halocli/blob/dd1451f586ef2118d8823857ef1a95f2097cbfe7/RELEASE.md),
[resumable release script](https://github.com/Midtown-Technology-Group/halocli/blob/dd1451f586ef2118d8823857ef1a95f2097cbfe7/scripts/release.py)
and [release workflow](https://github.com/Midtown-Technology-Group/halocli/blob/dd1451f586ef2118d8823857ef1a95f2097cbfe7/.github/workflows/release.yml).
The useful lessons are immutable identity, artifact-level smoke tests, clean CI
builds and reconciliation before retry. Its Python/MSI/winget publication lanes,
local polling loops and environment-specific release actions do not apply here.
No halocli source or private evidence is copied into this repository.
