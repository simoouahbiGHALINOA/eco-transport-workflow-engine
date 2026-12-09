# Architecture

The engine is a small, single-process HTTP application split into transport and domain layers:

```text
HTTP request
    ↓
src/server.mjs ── body/route parsing, status codes, serialized persistence
    ↓
src/workflow.mjs ── shipment validation, state machine, dependency/exception gates
    ↓
.data/transport-workflow-engine.json ── atomic snapshot with shipment audit history
```

## Domain model

A shipment records its origin and destination, prerequisite shipment IDs, lifecycle state, approved route, carrier handoff, open/resolved exceptions, and audit entries. The supported lifecycle is:

```text
planned → route_approved → carrier_handoff → in_transit → delivered
```

Every lifecycle edge is explicit. Callers cannot skip route approval or carrier handoff, deliver a shipment before it is in transit, or reopen a completed lifecycle. Route approval validates that the ordered waypoints begin at the shipment origin and end at its destination.

## Dependency and exception gates

Dependencies must identify existing shipments, which makes the creation-time dependency graph acyclic. A dependent shipment can be planned and have its route approved while prerequisites are in progress. Carrier handoff is denied until each prerequisite is delivered. `GET /shipments` and `GET /shipments/{id}` include a `gates` object with each prerequisite's current status and `canHandoff`.

Operational exceptions are attached to a shipment and remain open until an operator explicitly resolves them. Open exceptions suspend route approval, carrier handoff, and forward lifecycle events. Exception creation/resolution is itself audited.

## Audit and persistence

Each shipment carries a timestamped audit list. Entries capture the event name, acting user/system, and relevant route/carrier/exception details. The current storage adapter persists the full state as JSON: it serializes writes within the process, writes to a sibling temporary file, and atomically renames that file into place. `ECO_DATA_DIR` selects the storage directory.

This file adapter is intended for a local service or a single application instance. It does not provide cross-process locking, database transactions, authentication, authorization, retention policies, or distributed consistency. Deployments requiring concurrent replicas or regulated records should replace the storage adapter with a transactional database and enforce identity/permissions at the service boundary.

## HTTP boundary

The HTTP server accepts JSON objects up to 1 MiB and returns JSON errors with meaningful `400`, `404`, `409`, and `413` statuses. Mutations enter a promise queue to avoid lost updates between concurrent requests handled by one process. The domain workflow has no HTTP dependency and is tested through the API.

GitHub Pages serves the static project documentation only; it is not the runtime environment for this Node.js service.
