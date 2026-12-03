// SPDX-License-Identifier: AGPL-3.0-or-later
import { isDeepStrictEqual } from "node:util";
import { Unowned } from "alchemy/AdoptPolicy";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";

export interface ProbeIdentity {
  accountId: string;
  scriptName: string;
  workerId: string;
  deploymentId: string;
  versionId: string;
  namespaceId: string;
}

type AdoptedProbe = Resource<"Kadenco.CfAdoptedProbe", ProbeIdentity, ProbeIdentity>;

export const AdoptedProbe = Resource<AdoptedProbe>("Kadenco.CfAdoptedProbe");

export function cfAdoptionProvider(readProbe: (expected: ProbeIdentity) => Promise<ProbeIdentity>) {
  const mismatch = { _tag: "CfProbeMismatch", message: "Cloudflare probe identity has changed." };
  const verify = (expected: ProbeIdentity) =>
    Effect.tryPromise({
      try: () => readProbe(expected),
      catch: (error) => ({
        _tag: "CfProbeReadFailed",
        message:
          error instanceof Error && /^[a-z_]+$/.test(error.message)
            ? `The cf CLI could not verify the disposable probe (${error.message}).`
            : "The cf CLI could not verify the disposable probe.",
      }),
    }).pipe(
      Effect.flatMap((actual) =>
        isDeepStrictEqual(actual, expected) ? Effect.succeed(actual) : Effect.fail(mismatch),
      ),
    );

  const verifyTracked = (expected: ProbeIdentity, output: ProbeIdentity | undefined) =>
    isDeepStrictEqual(expected, output) ? verify(expected) : Effect.fail(mismatch);

  return Provider.succeed(AdoptedProbe, {
    read: ({ olds, output }) =>
      output ? verifyTracked(olds, output) : verify(olds).pipe(Effect.map(Unowned)),
    diff: ({ olds, news, output }) =>
      isDeepStrictEqual(olds, news)
        ? verifyTracked(olds, output).pipe(Effect.asVoid)
        : Effect.fail(mismatch),
    reconcile: ({ news, output }) => verifyTracked(news, output),
    delete: () =>
      Effect.fail({
        _tag: "CfProbeRetained",
        message: "Cloudflare probe cleanup is managed by cf.",
      }),
  });
}
