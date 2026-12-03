// SPDX-License-Identifier: AGPL-3.0-or-later
import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { threadIds, threads } from "./fixtures.ts";

const ThreadId = Schema.Literals(threadIds);
const Model = Schema.Struct({
  selected: ThreadId,
  draft: Schema.String,
  proposals: Schema.Array(Schema.Struct({ threadId: ThreadId, text: Schema.String })),
});

export const Message = UiSchema.TaggedEnum({
  OpenedThread: { threadId: ThreadId },
  EditedDraft: { value: Schema.String },
  ProposedMessage: {},
});

const maxDraft = 4000;

export const GuestThread = Html.component({
  name: "GuestThread",
  model: Model,
  message: Message,
}).make({
  init: () => ({ selected: "rollout-review", draft: "", proposals: [] }),
  update: {
    OpenedThread: ($, { threadId }) => $.evolve({ selected: threadId, draft: "" }),
    EditedDraft: ($, { value }) =>
      threads[$.model.selected].access === "propose"
        ? $.evolve({ draft: value.slice(0, maxDraft) })
        : $.model,
    ProposedMessage: ($) => {
      const { selected, draft } = $.model;
      const text = draft.trim();
      if (threads[selected].access !== "propose" || !text) return $.model;
      return $.evolve({
        proposals: (proposals) => [...proposals, { threadId: selected, text }],
        draft: "",
      });
    },
  },
  view: (h, model) => {
    const thread = threads[model.selected];
    const proposals = model.proposals.filter((item) => item.threadId === model.selected);
    return h.div.class("page").children(
      h.header
        .class("page-header")
        .children(h.h1("Shared threads"), h.p("Kadenco collaboration demo using sample data")),
      h.main.class("layout").children(
        h.nav
          .attr("aria-label", "Sample threads")
          .class("threads")
          .children(
            h.h2("Your threads"),
            ...threadIds.map((threadId) =>
              h.button
                .attr("type", "button")
                .attr("aria-pressed", model.selected === threadId ? "true" : "false")
                .on("click", Message.OpenedThread({ threadId }))
                .children(threads[threadId].title),
            ),
          ),
        h.section
          .class("panel")
          .attr("aria-label", thread.title)
          .children(
            h.h2(thread.title),
            thread.access === "unavailable"
              ? h.p.attr("role", "status").children("This thread is unavailable to your account.")
              : [
                  h.p.class("scope").children(thread.host, " · ", model.selected),
                  h.p
                    .attr("role", "status")
                    .children(
                      thread.access === "propose" ? "View and propose messages" : "View only",
                    ),
                  h.ol
                    .attr("aria-label", "Thread messages")
                    .class("timeline")
                    .children(
                      ...thread.items.map((item) => h.li(h.strong(item.author), h.p(item.message))),
                    ),
                  ...(thread.access === "propose"
                    ? [
                        h.section.class("compose").children(
                          h.label.attr("for", "draft").children("Propose a message"),
                          h.textarea
                            .attr("id", "draft")
                            .attr("rows", "4")
                            .attr("maxlength", String(maxDraft))
                            .value(model.draft)
                            .on("input", ({ value }) => Message.EditedDraft({ value })),
                          h.p(
                            "An authorized reviewer must approve your proposal before a T3 run can start.",
                          ),
                          h.button
                            .attr("type", "button")
                            .disabled(!model.draft.trim())
                            .on("click", Message.ProposedMessage())
                            .children("Propose message"),
                        ),
                        h.ol
                          .class("proposals")
                          .attr("aria-label", "Sample proposals")
                          .attr("aria-live", "polite")
                          .children(
                            ...proposals.map((item) =>
                              h.li(h.strong("Pending owner review"), h.p(item.text)),
                            ),
                          ),
                      ]
                    : []),
                ],
          ),
      ),
    );
  },
});
