// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import type { ProbeIdentity } from "./cf-adoption-provider.ts";
import { probeClass } from "./stack-config.ts";

const exec = promisify(execFile);

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw Error("unexpected_cf_response");
  return value as Record<string, unknown>;
}

function objects(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw Error("unexpected_cf_response");
  return (value as unknown[]).map(object);
}

export async function readCfProbe(expected: ProbeIdentity): Promise<ProbeIdentity> {
  if (!/^kadenco-alchemy-proof-[a-f0-9]{12}$/.test(expected.scriptName))
    throw Error("expected_disposable_proof_worker");
  const { KADENCO_CF_ENTRYPOINT: entry, KADENCO_CF_PROFILE: profile } = process.env;
  if (!entry || !isAbsolute(entry) || basename(entry) !== "cf")
    throw Error("expected_installed_cf_entrypoint");
  if (profile && !/^[\w-]+$/.test(profile)) throw Error("invalid_cf_profile");
  if (
    ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_API_KEY", "CLOUDFLARE_EMAIL"].some(
      (key) => key in process.env,
    )
  )
    throw Error("expected_cf_profile_authentication");
  const pkg = object(JSON.parse(await readFile(join(dirname(entry), "../package.json"), "utf8")));
  if (pkg.name !== "cf" || pkg.version !== "1.0.0-beta.26") throw Error("unexpected_cf_version");

  // Keep application .env and project settings out of these account reads.
  const cwd = await mkdtemp(join(tmpdir(), "kadenco-cf-adoption-"));
  const cf = async (...argv: string[]): Promise<unknown> => {
    const { stdout } = await exec(
      process.execPath,
      [entry, ...argv, ...(profile ? ["--profile", profile] : [])],
      {
        cwd,
        env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: expected.accountId },
        timeout: 45_000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      },
    ).catch((error: unknown) => {
      const action = argv.slice(0, 2).join("_").replaceAll("-", "_");
      const timedOut =
        typeof error === "object" && error !== null && "killed" in error && error.killed;
      throw Error(`cf_${action}_${timedOut ? "timeout" : "failed"}`);
    });
    return JSON.parse(stdout);
  };
  try {
    const worker = object(await cf("workers", "get", expected.scriptName));
    const subdomain = object(worker.subdomain);
    const references = object(worker.references);
    const [objectReference, ...otherObjects] = objects(references.durable_objects);
    if (
      worker.name !== expected.scriptName ||
      worker.id !== expected.workerId ||
      objects(references.domains).length !== 0 ||
      otherObjects.length !== 0 ||
      objectReference?.worker_id !== expected.workerId ||
      objectReference?.namespace_id !== expected.namespaceId ||
      subdomain.enabled !== false ||
      subdomain.previews_enabled !== false
    )
      throw Error("unexpected_cf_worker");

    const deployments = object(
      await cf("workers", "deployments", "list", "--worker", expected.scriptName),
    );
    const [deployment] = objects(deployments.deployments);
    const versions = objects(deployment?.versions);
    if (
      versions.length !== 1 ||
      versions[0].percentage !== 100 ||
      versions[0].version_id !== expected.versionId ||
      deployment.id !== expected.deploymentId
    )
      throw Error("unexpected_cf_deployment");

    const version = object(
      await cf("workers", "versions", "get", expected.versionId, "--worker-id", expected.workerId),
    );
    const bindings = objects(version.bindings);
    const fleetBindings = bindings.filter(({ name }) => name === "FLEETS");
    const [fleet] = fleetBindings;
    if (
      version.id !== expected.versionId ||
      fleetBindings.length !== 1 ||
      fleet.type !== "durable_object_namespace" ||
      fleet.class_name !== probeClass ||
      (fleet.namespace_id !== undefined && fleet.namespace_id !== expected.namespaceId) ||
      (fleet.script_name !== undefined &&
        fleet.script_name !== null &&
        fleet.script_name !== expected.scriptName)
    )
      throw Error("unexpected_cf_fleet_binding");

    let foundNamespace = false;
    for (let page = 1; page <= 100; page++) {
      const namespaces = objects(
        await cf(
          "durable-objects",
          "namespaces",
          "list",
          "--page",
          String(page),
          "--per-page",
          "100",
        ),
      );
      const [namespace, ...duplicates] = namespaces.filter(
        ({ id, script, class: className }) =>
          id === expected.namespaceId ||
          (script === expected.scriptName && className === probeClass),
      );
      if (namespace) {
        if (
          foundNamespace ||
          duplicates.length !== 0 ||
          namespace.id !== expected.namespaceId ||
          namespace.class !== probeClass ||
          namespace.script !== expected.scriptName ||
          namespace.use_sqlite !== true
        )
          throw Error("unexpected_cf_namespace");
        foundNamespace = true;
      }
      if (namespaces.length < 100) {
        if (!foundNamespace) throw Error("cf_namespace_not_found");
        return expected;
      }
    }
    throw Error("cf_namespace_inventory_incomplete");
  } finally {
    await rmdir(cwd);
  }
}
