import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { once } from "node:events";
import path from "node:path";
import test from "node:test";
import { createApp } from "../src/server.mjs";

async function startApp(t, dataDirectory = path.join(process.cwd(), ".test-data", randomUUID())) {
  await mkdir(dataDirectory, { recursive: true });
  const server = createApp({ dataDirectory });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const stop = async () => {
    if (!server.listening) return;
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  };
  t.after(async () => {
    await stop();
    await rm(dataDirectory, { recursive: true, force: true });
  });
  return { baseUrl, stop };
}

async function post(baseUrl, route, body) {
  const response = await fetch(`${baseUrl}${route}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { response, body: await response.json() };
}

async function createShipment(baseUrl, id, fields = {}) {
  const result = await post(baseUrl, "/shipments", {
    id,
    origin: "Rotterdam",
    destination: "Berlin",
    ...fields,
  });
  assert.equal(result.response.status, 201);
  return result.body;
}

async function approveRoute(baseUrl, id) {
  return post(baseUrl, `/shipments/${id}/route-approval`, {
    approvedBy: "dispatch",
    waypoints: ["Rotterdam", "Utrecht", "Berlin"],
  });
}

async function finishShipment(baseUrl, id) {
  const handoff = await post(baseUrl, `/shipments/${id}/handoff`, {
    carrier: "NorthStar Freight",
    reference: `ref-${id}`,
  });
  assert.equal(handoff.response.status, 200);
  const departed = await post(baseUrl, `/shipments/${id}/events`, { event: "in_transit", actor: "driver-7" });
  assert.equal(departed.response.status, 200);
  const delivered = await post(baseUrl, `/shipments/${id}/events`, { event: "delivered", actor: "receiver-3" });
  assert.equal(delivered.response.status, 200);
}

test("shipment lifecycle enforces dependencies and exposes the gate", async (t) => {
  const { baseUrl } = await startApp(t);
  const parent = await createShipment(baseUrl, "load-parent");
  const child = await createShipment(baseUrl, "load-child", { dependencies: [parent.id] });
  assert.equal(child.status, "planned");

  const earlyHandoff = await post(baseUrl, "/shipments/load-child/handoff", {
    carrier: "NorthStar Freight",
    reference: "ref-child",
  });
  assert.equal(earlyHandoff.response.status, 409);

  assert.equal((await approveRoute(baseUrl, parent.id)).response.status, 200);
  assert.equal((await approveRoute(baseUrl, child.id)).response.status, 200);
  const blocked = await post(baseUrl, "/shipments/load-child/handoff", {
    carrier: "NorthStar Freight",
    reference: "ref-child",
  });
  assert.equal(blocked.response.status, 409);
  assert.deepEqual(blocked.body.details.dependencies, [{ id: "load-parent", status: "route_approved" }]);

  await finishShipment(baseUrl, parent.id);
  const ready = await fetch(`${baseUrl}/shipments/load-child`).then((response) => response.json());
  assert.equal(ready.gates.canHandoff, true);
  assert.equal(ready.gates.dependencies[0].satisfied, true);

  const raised = await post(baseUrl, "/shipments/load-child/exceptions", {
    id: "weather-1",
    code: "WEATHER_DELAY",
    description: "Severe weather near the border",
    raisedBy: "control-room",
  });
  assert.equal(raised.response.status, 201);
  assert.equal(raised.body.status, "open");
  const exceptionGate = await fetch(`${baseUrl}/shipments/load-child`).then((response) => response.json());
  assert.equal(exceptionGate.gates.canHandoff, false);

  const held = await post(baseUrl, "/shipments/load-child/handoff", {
    carrier: "NorthStar Freight",
    reference: "ref-child",
  });
  assert.equal(held.response.status, 409);
  assert.match(held.body.error, /open exceptions/);

  const resolved = await post(baseUrl, "/shipments/load-child/exceptions/weather-1/resolve", {
    resolvedBy: "control-room",
  });
  assert.equal(resolved.response.status, 200);
  assert.equal(resolved.body.exceptions[0].status, "resolved");
  await finishShipment(baseUrl, child.id);

  const completed = await fetch(`${baseUrl}/shipments/load-child`).then((response) => response.json());
  assert.equal(completed.status, "delivered");
  assert.deepEqual(completed.audit.map((entry) => entry.type), [
    "shipment_created",
    "route_approved",
    "exception_raised",
    "exception_resolved",
    "carrier_handoff",
    "in_transit",
    "delivered",
  ]);
});

test("route approval validates endpoints and lifecycle events are ordered", async (t) => {
  const { baseUrl } = await startApp(t);
  await createShipment(baseUrl, "route-check");
  const invalidRoute = await post(baseUrl, "/shipments/route-check/route-approval", {
    approvedBy: "dispatcher",
    waypoints: ["Antwerp", "Berlin"],
  });
  assert.equal(invalidRoute.response.status, 400);

  const prematureDelivery = await post(baseUrl, "/shipments/route-check/events", {
    event: "delivered",
    actor: "receiver",
  });
  assert.equal(prematureDelivery.response.status, 409);

  assert.equal((await approveRoute(baseUrl, "route-check")).response.status, 200);
  await finishShipment(baseUrl, "route-check");
  const shipment = await fetch(`${baseUrl}/shipments/route-check`).then((response) => response.json());
  assert.equal(shipment.status, "delivered");
  assert.deepEqual(shipment.route.waypoints, ["Rotterdam", "Utrecht", "Berlin"]);
  assert.equal(shipment.carrier.name, "NorthStar Freight");
});

test("creation validation, unknown dependencies, and concurrent duplicate IDs are safe", async (t) => {
  const { baseUrl } = await startApp(t);
  const missingDependency = await post(baseUrl, "/shipments", {
    id: "orphan",
    origin: "Rotterdam",
    destination: "Berlin",
    dependencies: ["not-created"],
  });
  assert.equal(missingDependency.response.status, 404);

  const duplicateDependencies = await post(baseUrl, "/shipments", {
    id: "invalid-deps",
    origin: "Rotterdam",
    destination: "Berlin",
    dependencies: ["same", "same"],
  });
  assert.equal(duplicateDependencies.response.status, 400);

  const attempts = await Promise.all([
    post(baseUrl, "/shipments", { id: "parallel", origin: "Rotterdam", destination: "Berlin" }),
    post(baseUrl, "/shipments", { id: "parallel", origin: "Rotterdam", destination: "Berlin" }),
  ]);
  assert.deepEqual(attempts.map(({ response }) => response.status).sort(), [201, 409]);
  const list = await fetch(`${baseUrl}/shipments`).then((response) => response.json());
  assert.equal(list.shipments.filter((shipment) => shipment.id === "parallel").length, 1);
});

test("HTTP errors are explicit and a raised exception blocks progression until resolved", async (t) => {
  const { baseUrl } = await startApp(t);
  const health = await fetch(`${baseUrl}/health`).then((response) => response.json());
  assert.deepEqual(health, { status: "ok", service: "eco-transport-workflow-engine" });

  const malformed = await fetch(`${baseUrl}/shipments`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  });
  assert.equal(malformed.status, 400);
  assert.match((await malformed.json()).error, /valid JSON/);

  const created = await createShipment(baseUrl, "hold-load");
  assert.equal(created.status, "planned");
  assert.equal((await approveRoute(baseUrl, created.id)).response.status, 200);
  const exception = await post(baseUrl, `/shipments/${created.id}/exceptions`, {
    id: "damage",
    code: "CARGO_DAMAGE",
    description: "Packaging is damaged",
    raisedBy: "warehouse",
  });
  assert.equal(exception.response.status, 201);

  const held = await post(baseUrl, `/shipments/${created.id}/events`, {
    event: "in_transit",
    actor: "driver",
  });
  assert.equal(held.response.status, 409);
  assert.match(held.body.error, /open exceptions/);
  assert.equal((await post(baseUrl, `/shipments/${created.id}/exceptions/damage/resolve`, {
    resolvedBy: "warehouse",
  })).response.status, 200);
  assert.equal((await post(baseUrl, `/shipments/${created.id}/events`, {
    event: "in_transit",
    actor: "driver",
  })).response.status, 409);
});

test("shipment state survives a service restart", async (t) => {
  const dataDirectory = path.join(process.cwd(), ".test-data", randomUUID());
  const first = await startApp(t, dataDirectory);
  const created = await createShipment(first.baseUrl, "persisted-load");
  assert.equal(created.status, "planned");
  await first.stop();

  const second = await startApp(t, dataDirectory);
  const restored = await fetch(`${second.baseUrl}/shipments/persisted-load`).then((response) => response.json());
  assert.equal(restored.id, "persisted-load");
  assert.equal(restored.origin, "Rotterdam");
  assert.equal(restored.audit[0].type, "shipment_created");
});
