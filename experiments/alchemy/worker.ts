// SPDX-License-Identifier: AGPL-3.0-or-later
import { DurableObject } from "cloudflare:workers";
import { probeObject } from "./stack-config.ts";

interface Env {
  FLEETS: DurableObjectNamespace<FleetProbe>;
  PROBE_REVISION: string;
}

export class FleetProbe extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    const sql = this.ctx.storage.sql;
    sql.exec("CREATE TABLE IF NOT EXISTS proof (id INTEGER PRIMARY KEY, nonce TEXT NOT NULL)");
    if (request.method === "PUT") {
      // The only write is a fixed synthetic value. Repeated writes yield the same row.
      sql.exec("INSERT OR IGNORE INTO proof VALUES (1, ?)", crypto.randomUUID());
    }
    const row = sql.exec<{ nonce: string }>("SELECT nonce FROM proof WHERE id = 1").toArray()[0];
    return Response.json({
      id: this.ctx.id.toString(),
      nonce: row?.nonce ?? null,
      revision: this.env.PROBE_REVISION,
    });
  }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> | Response {
    if (new URL(request.url).pathname !== "/proof") return new Response(null, { status: 404 });
    if (request.method !== "GET" && request.method !== "PUT")
      return new Response(null, { status: 405, headers: { Allow: "GET, PUT" } });
    return env.FLEETS.getByName(probeObject).fetch(request);
  },
};
