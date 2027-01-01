// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../dist/store.mjs";
import { deliveryHistory, relayDiagnostics } from "../dist/delivery-history.mjs";
import { httpServer } from "../dist/server.mjs";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { listenLoopback } from "./support/listen.mjs";
const event_id = "evt_" + "a".repeat(64),
  subscription_id = "owned",
  id = subscription_id + ":" + event_id;
function fixture(store = new Store(":memory:", randomBytes(32))) {
  const policy = {
    principals: [
      {
        id: "owner",
        sessions: ["session"],
        tokenSha256: createHash("sha256").update("fixture-token").digest("hex"),
      },
    ],
    sessions: [],
  };
  store.put("subscription", subscription_id, {
    id: subscription_id,
    owner: "owner",
    name: "t3.task.finished",
    sessionId: "session",
    active: true,
    expires: null,
    nonExpiring: true,
    url: "https://private.invalid/?token=SECRET",
    secret: "SECRET",
  });
  store.put("delivery", id, {
    id,
    subId: subscription_id,
    status: "pending",
    attempts: 0,
    nextAt: Date.now(),
    event: { eventId: event_id, name: "t3.task.finished", data: { result: "SECRET" } },
  });
  return {
    store,
    policy: () => policy,
    now: Date.now,
    sessions: () => [],
    grant(owner, session) {
      if (owner !== "owner" || session !== "session" || policy.principals[0].enabled === false)
        throw Object.assign(Error("forbidden"), { reason: "forbidden" });
      return { id: session };
    },
  };
}
test("exact event history paginates retained results across reopen without exposing secrets or performing effects", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "kadenco-history-")),
    path = join(dir, "state.db"),
    key = randomBytes(32);
  let store = new Store(path, key),
    b = fixture(store);
  store.audit("webhook.delivery", id, "pending:503");
  store.audit("webhook.delivery", "other", "acknowledged:204");
  store.audit("webhook.delivery", id, "acknowledged:204");
  store.db
    .prepare("UPDATE audit SET at=? WHERE subject=? AND outcome='acknowledged:204'")
    .run(new Date(Date.now() - 60000).toISOString(), id);
  store.put("delivery", id, {
    ...store.get("delivery", id),
    attempts: 2,
    status: "acknowledged",
    httpStatus: 204,
  });
  const first = await deliveryHistory(b, "owner", { subscription_id, event_id, limit: 1 });
  assert.equal(first.items[0].http_status, 503);
  assert.ok(first.next_cursor);
  assert.deepEqual(
    (await deliveryHistory(b, "owner", { subscription_id, event_id, limit: 1 })).items,
    first.items,
    "replayed reads do not append or duplicate evidence",
  );
  store.close();
  store = new Store(path, key);
  b = { ...b, store };
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const second = await deliveryHistory(b, "owner", {
    subscription_id,
    event_id,
    cursor: first.next_cursor,
    limit: 1,
  });
  assert.equal(second.items[0].http_status, 204);
  assert.ok(
    Date.parse(second.items[0].at) < Date.parse(first.items[0].at),
    "audit sequence, not a misleading wall-clock sort, orders out-of-order timestamps",
  );
  assert.equal(second.next_cursor, null);
  assert.equal(second.delivery_acknowledged, true);
  assert.equal(second.agent_execution, "not_checked");
  assert.equal(JSON.stringify(second).includes("SECRET"), false);
  assert.equal(store.all("command").length, 0);
});
test("quarantined centralization remains inspectable without replaying or disclosing its failure payload", async (t) => {
  const b = fixture();
  t.after(() => b.store.close());
  b.store.put("delivery", id, {
    ...b.store.get("delivery", id),
    status: "centralization_quarantined",
    centralization_failure: "SECRET",
  });
  const before = b.store.get("delivery", id);
  const result = await deliveryHistory(b, "owner", { subscription_id, event_id });
  assert.equal(result.current.state, "centralization_quarantined");
  assert.equal(result.current.next_at, null);
  assert.equal(result.delivery_acknowledged, false);
  assert.equal(result.agent_execution, "not_checked");
  assert.equal(JSON.stringify(result).includes("SECRET"), false);
  assert.deepEqual(b.store.get("delivery", id), before);
  assert.equal(b.store.all("command").length, 0);
});
test("history rejects foreign owners, revoked grants, expired subscriptions and rebound cursor identity", async (t) => {
  const b = fixture();
  t.after(() => b.store.close());
  await assert.rejects(deliveryHistory(b, "other", { subscription_id, event_id }), /forbidden/);
  for (const cursor of [
    { source: "central_audit", delivery_id: id, after_sequence: 0 },
    { source: "edge_audit", delivery_id: "other:" + event_id, after_sequence: 1 },
  ])
    await assert.rejects(
      deliveryHistory(b, "owner", { subscription_id, event_id, cursor }),
      /history_source_changed/,
    );
  b.store.put("subscription", subscription_id, {
    ...b.store.get("subscription", subscription_id),
    expires: 1,
  });
  await assert.rejects(deliveryHistory(b, "owner", { subscription_id, event_id }), /forbidden/);
  b.store.put("subscription", subscription_id, {
    ...b.store.get("subscription", subscription_id),
    expires: null,
  });
  b.policy().principals[0].enabled = false;
  await assert.rejects(deliveryHistory(b, "owner", { subscription_id, event_id }), /forbidden/);
});
function centralFixture(t) {
  const b = fixture();
  t.after(() => b.store.close());
  b.store.put("delivery", id, {
    ...b.store.get("delivery", id),
    status: "centralized",
    central_id: "central-exact",
  });
  return b;
}
test("central history keeps permits distinct from current receipt, validates ordering and rechecks revocation after await", async (t) => {
  const b = centralFixture(t);
  let revoke = false,
    badOrder = false,
    calls = 0;
  b.deliveryHistory = async (owner, central, after, limit) => {
    assert.equal(owner, "owner");
    assert.equal(central, "central-exact");
    assert.equal(limit, 50);
    calls++;
    if (revoke) b.policy().principals[0].enabled = false;
    return {
      id: central,
      subscription_id,
      event_id,
      state: "acknowledged",
      attempts: 1,
      http_status: 204,
      next_at: null,
      items: [
        {
          sequence: badOrder ? after : 8,
          at: Date.now(),
          operation: "outbox_begin",
          principal_id: "executor",
        },
      ],
      next_sequence: null,
      delivery_acknowledged: true,
      agent_completed: false,
      secret: "SECRET",
    };
  };
  const r = await deliveryHistory(b, "owner", { subscription_id, event_id });
  assert.equal(r.items[0].evidence, "dispatch_permitted");
  assert.equal(r.agent_execution, "not_checked");
  assert.equal(JSON.stringify(r).includes("SECRET"), false);
  badOrder = true;
  await assert.rejects(
    deliveryHistory(b, "owner", { subscription_id, event_id }),
    /source_unavailable/,
  );
  badOrder = false;
  revoke = true;
  await assert.rejects(deliveryHistory(b, "owner", { subscription_id, event_id }), /forbidden/);
  assert.equal(calls, 3);
});
test("central history resumes at the last sequence and rejects pages beyond the requested limit", async (t) => {
  const b = centralFixture(t);
  const input = { subscription_id, event_id, limit: 1 };
  const page = (sequences, next_sequence) => ({
    id: "central-exact",
    subscription_id,
    event_id,
    state: "pending",
    attempts: 1,
    http_status: null,
    next_at: null,
    items: sequences.map((sequence) => ({
      sequence,
      at: Date.now(),
      operation: "outbox_claim",
      principal_id: "executor",
    })),
    next_sequence,
    delivery_acknowledged: false,
    agent_completed: false,
  });
  b.deliveryHistory = async (_owner, _central, after, limit) => {
    assert.equal(limit, 1);
    if (after === 0) return page([7], 7);
    assert.equal(after, 7);
    return page([9], null);
  };
  const first = await deliveryHistory(b, "owner", input);
  assert.deepEqual(first.next_cursor, {
    source: "central_audit",
    delivery_id: id,
    after_sequence: 7,
  });
  const resume = { ...input, cursor: first.next_cursor };
  const second = await deliveryHistory(b, "owner", resume);
  assert.deepEqual(
    second.items.map((item) => item.sequence),
    [9],
  );
  assert.equal(second.next_cursor, null);
  b.deliveryHistory = async () => page([9, 10], 10);
  await assert.rejects(deliveryHistory(b, "owner", resume), { reason: "source_unavailable" });
  const larger = await deliveryHistory(b, "owner", { ...resume, limit: 2 });
  assert.equal(larger.items.length, 2);
  assert.equal(larger.next_cursor.after_sequence, 10);
  for (const invalid of [page([9, 9], 9), page([10, 9], 9), page([9, 10], 9)]) {
    b.deliveryHistory = async () => invalid;
    await assert.rejects(deliveryHistory(b, "owner", { ...resume, limit: 2 }), {
      reason: "source_unavailable",
    });
  }
});
test("relay diagnostics are principal-scoped, redact arbitrary fields and advance across empty pages", async (t) => {
  const b = fixture();
  t.after(() => b.store.close());
  b.deliveryHistory = async () => ({});
  b.relayDiagnosticAccess = async () => {};
  const row = {
    at: new Date().toISOString(),
    host: "@central_http",
    kind: "central_http",
    principal_id: "other",
    initiator_id: null,
    parent_correlation_id: null,
    correlation_id: randomUUID(),
    operation: "status",
    duration_ms: 4,
    outcome: "ok",
    http_status: 200,
    headers: { authorization: "SECRET" },
  };
  b.store.diagnostic(row);
  b.store.diagnostic({ ...row, principal_id: "owner", correlation_id: randomUUID() });
  const first = await relayDiagnostics(b, "owner", { limit: 1 });
  assert.equal(first.items.length, 0);
  assert.ok(first.next_cursor);
  const next = await relayDiagnostics(b, "owner", { limit: 1, after_sequence: first.next_cursor });
  assert.equal(next.items.length, 1);
  assert.equal(next.next_cursor, null);
  assert.equal(JSON.stringify(next).includes("SECRET"), false);
  b.policy().principals[0].enabled = false;
  await assert.rejects(relayDiagnostics(b, "owner", {}), /forbidden/);
});
test("MCP exposes read-only history and scoped request diagnostics through the existing authenticated owner surface", async (t) => {
  const b = fixture();
  b.deliveryHistory = async () => ({});
  b.relayDiagnosticAccess = async () => {};
  const server = httpServer(b);
  await listenLoopback(server);
  const client = new Client(
    { name: "fixture", version: "1" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  t.after(async () => {
    await client.close();
    await new Promise((r) => server.close(r));
    b.store.close();
  });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.address().port}/mcp`), {
      requestInit: { headers: { Authorization: "Bearer fixture-token" } },
    }),
  );
  const tools = (await client.listTools()).tools;
  for (const name of ["get_event_delivery_history", "get_relay_request_diagnostics"])
    assert.equal(tools.find((tool) => tool.name === name).annotations.readOnlyHint, true);
  const name = "get_event_delivery_history";
  const schema = tools.find((tool) => tool.name === name).inputSchema;
  assert.match(schema.properties.cursor.description, /next_cursor/);
  b.store.audit("webhook.delivery", id, "pending:503");
  b.store.audit("webhook.delivery", id, "acknowledged:204");
  const args = { subscription_id, event_id, limit: 1 };
  const first = (await client.callTool({ name, arguments: args })).structuredContent;
  assert.equal(first.current.attempts, 0);
  assert.equal(first.items[0].http_status, 503);
  const second = await client.callTool({ name, arguments: { ...args, cursor: first.next_cursor } });
  assert.equal(second.structuredContent.items[0].http_status, 204);
  assert.equal(second.structuredContent.next_cursor, null);
  assert.equal(
    (await client.callTool({ name: "get_relay_request_diagnostics", arguments: {} }))
      .structuredContent.items.length,
    0,
  );
  assert.equal(b.store.all("command").length, 0);
});

test("project-limited readers can read host-level coverage history but not foreign thread events (#55)", async (t) => {
  const b = fixture();
  t.after(() => b.store.close());
  const fleetSub = "fleet";
  b.store.put("subscription", fleetSub, {
    id: fleetSub,
    owner: "owner",
    name: "t3.fleet.activity",
    scope: "authorized_fleet",
    active: true,
    expires: null,
    nonExpiring: true,
    url: "https://callbacks.example.com/fleet",
    secret: "SECRET",
  });
  const put = (eventId, data) =>
    b.store.put("delivery", fleetSub + ":" + eventId, {
      id: fleetSub + ":" + eventId,
      subId: fleetSub,
      status: "pending",
      attempts: 0,
      nextAt: Date.now(),
      event: { eventId, name: "t3.fleet.activity", data },
    });
  const coverage = "evt_" + "c".repeat(64),
    thread = "evt_" + "d".repeat(64);
  put(coverage, { host: "a", kind: "coverage_changed", state: "available" });
  put(thread, { host: "a", kind: "task_finished", project_id: "other", thread_id: "t" });
  const grants = [];
  b.fleetReads = {
    grant(owner, host, project) {
      if (owner !== "owner" || host !== "a" || (project !== undefined && project !== "p"))
        throw Object.assign(Error("forbidden"), { reason: "forbidden" });
      return { grant: { host: "a", projectIds: ["p"] } };
    },
  };
  b.fleetEvents = { grant: (...a) => grants.push(a) };
  const history = await deliveryHistory(b, "owner", {
    subscription_id: fleetSub,
    event_id: coverage,
  });
  assert.ok(history);
  await assert.rejects(
    deliveryHistory(b, "owner", { subscription_id: fleetSub, event_id: thread }),
    /forbidden/,
  );
});
