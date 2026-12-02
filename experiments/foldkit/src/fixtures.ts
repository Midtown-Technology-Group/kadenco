// SPDX-License-Identifier: AGPL-3.0-or-later
export const threadIds = ["rollout-review", "build-summary", "owner-notes"] as const;
export type ThreadId = (typeof threadIds)[number];

type Thread = {
  readonly title: string;
  readonly host: string;
  readonly access: "view" | "propose" | "unavailable";
  readonly items: ReadonlyArray<{ readonly author: string; readonly message: string }>;
};

export const threads: Readonly<Record<ThreadId, Thread>> = {
  "rollout-review": {
    title: "Rollout review",
    host: "demo-edge",
    access: "propose",
    items: [
      {
        author: "Owner",
        message: "Please review the last rollout check before we close this thread.",
      },
      {
        author: "Agent",
        message: "The staging check passed. The owner will review the release receipt.",
      },
    ],
  },
  "build-summary": {
    title: "Build summary",
    host: "demo-builder",
    access: "view",
    items: [
      { author: "Agent", message: "The test and packaging jobs passed for the sample build." },
    ],
  },
  "owner-notes": {
    title: "Requested thread",
    host: "demo-edge",
    access: "unavailable",
    items: [],
  },
};
