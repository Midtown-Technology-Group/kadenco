// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserHost } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { GuestThread } from "./guest-thread.ts";

const root = document.getElementById("app");
if (!root) throw Error("Missing guest thread mount");
Layer.launch(BrowserHost.mount(GuestThread, {}, root)).pipe(Effect.runFork);
