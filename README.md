# ECO Transport Workflow Engine

A dependency-free Node.js service for coordinating a shipment from planning through route approval, carrier handoff, transit, and delivery. It records an append-only audit trail and prevents handoff or lifecycle progression when prerequisite shipments or exception gates are unresolved.

## Requirements and start

- Node.js 22 or newer
- npm

```powershell
npm ci
npm start
```

The service listens on `http://127.0.0.1:4173`. Shipment records are stored atomically in `.data/transport-workflow-engine.json`; set `ECO_DATA_DIR` to use another directory. Set `PORT` to change the listening port.

## Shipment lifecycle

```text
planned → route_approved → carrier_handoff → in_transit → delivered
```

- A route must include the shipment's origin and destination in order.
- Handoff requires an approved route, no open exceptions, and every declared dependency to be delivered.
- Open exceptions hold route approval and forward lifecycle transitions until resolved.
- Lifecycle changes, handoffs, and exception changes append actor- and time-stamped audit entries.

## HTTP API

All request and response bodies use JSON. `GET /health` returns service status.

| Method and path | Description |
| --- | --- |
| `GET /shipments` | List shipments and current dependency/exception gates |
| `POST /shipments` | Create a planned shipment |
| `GET /shipments/{id}` | Read shipment, route, carrier, exceptions, audit, and gates |
| `POST /shipments/{id}/route-approval` | Approve a route |
| `POST /shipments/{id}/handoff` | Record carrier acceptance |
| `POST /shipments/{id}/events` | Record `in_transit` or `delivered` |
| `POST /shipments/{id}/exceptions` | Raise an operational exception |
| `POST /shipments/{id}/exceptions/{exceptionId}/resolve` | Resolve an open exception |

Create a shipment:

```json
{
  "id": "load-100",
  "origin": "Rotterdam",
  "destination": "Berlin",
  "dependencies": [],
  "createdBy": "planner-4"
}
```

`dependencies` may reference existing shipments. A dependent shipment cannot be handed to its carrier until those shipments have reached `delivered`.

Approve a route:

```json
{
  "approvedBy": "dispatcher-2",
  "waypoints": ["Rotterdam", "Utrecht", "Berlin"]
}
```

Record a handoff, lifecycle event, or exception:

```json
{ "carrier": "NorthStar Freight", "reference": "NSF-8742", "actor": "dock-3" }
```

```json
{ "event": "in_transit", "actor": "driver-7" }
```

```json
{
  "id": "weather-1",
  "code": "WEATHER_DELAY",
  "description": "Severe weather near the border",
  "raisedBy": "control-room"
}
```

Example request:

```powershell
curl.exe -H "Content-Type: application/json" -d "{\"id\":\"load-100\",\"origin\":\"Rotterdam\",\"destination\":\"Berlin\"}" http://127.0.0.1:4173/shipments
```

Workflow conflicts return HTTP `409` with a reason and, for blocked dependencies, the unsatisfied shipment IDs and statuses. Invalid input returns `400`; missing records return `404`.

## Development

```powershell
npm ci
npm run lint
npm test
npm run check
npm run build
```

The test suite covers the complete shipment lifecycle, dependency gates, route validation, exception holds/resolution, audit records, persistence behavior through HTTP, and concurrent duplicate creation. See [Architecture](docs/architecture.md) for implementation boundaries and operational assumptions.

## Deployment

The GitHub Pages site publishes the static documentation under `docs/`. It does not host the Node.js API. Run the service in a Node.js environment to process live shipment workflows.
