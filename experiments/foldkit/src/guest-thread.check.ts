// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from "node:assert/strict";
import { test } from "node:test";
import { Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { GuestThread, Message } from "./guest-thread.ts";

test("proposals are trimmed, scoped to the selected thread, and stored once", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const story = yield* Story.make(GuestThread, {});
        story.send(Message.EditedDraft({ value: "  Please confirm the release receipt.  " }));
        story.send(Message.ProposedMessage()).send(Message.ProposedMessage());
        assert.deepEqual(story.model.proposals, [
          { threadId: "rollout-review", text: "Please confirm the release receipt." },
        ]);
        assert.equal(story.model.draft, "");
      }),
    ),
  ));

test("changing the target clears unsent text and refuses proposals without permission", () =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const story = yield* Story.make(GuestThread, {});
        story.send(Message.EditedDraft({ value: "Draft for the rollout." }));
        for (const threadId of ["build-summary", "owner-notes"] as const) {
          story.send(Message.OpenedThread({ threadId }));
          story.send(Message.EditedDraft({ value: "Unexpected proposal" }));
          story.send(Message.ProposedMessage());
          assert.equal(story.model.draft, "");
          assert.equal(story.model.proposals.length, 0);
        }
      }),
    ),
  ));
