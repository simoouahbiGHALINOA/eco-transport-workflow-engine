const SHIPMENT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const ACTIVE_STATES = ["planned", "route_approved", "carrier_handoff", "in_transit", "delivered"];

export class WorkflowError extends Error {
  constructor(status, message, details) {
    super(message);
    this.name = "WorkflowError";
    this.status = status;
    this.details = details;
  }
}

function requireText(value, field, maxLength = 200) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new WorkflowError(400, `${field} must be a non-empty string of at most ${maxLength} characters`);
  }
  return value.trim();
}

function shipmentId(value, field = "id") {
  if (typeof value !== "string" || !SHIPMENT_ID.test(value)) {
    throw new WorkflowError(400, `${field} must be 1-80 letters, numbers, dots, underscores, colons, or hyphens`);
  }
  return value;
}

function requireShipment(state, id) {
  const shipment = state.shipments.find((item) => item.id === id);
  if (!shipment) throw new WorkflowError(404, `shipment ${id} was not found`);
  return shipment;
}

function activeExceptions(shipment) {
  return shipment.exceptions.filter((item) => item.status === "open");
}

function appendAudit(shipment, type, actor, details, now) {
  shipment.audit.push({ type, actor, at: now(), details });
  shipment.updatedAt = shipment.audit.at(-1).at;
}

function assertNoOpenExceptions(shipment) {
  const exceptions = activeExceptions(shipment);
  if (exceptions.length) {
    throw new WorkflowError(409, "open exceptions block workflow progression", {
      exceptions: exceptions.map(({ id, code }) => ({ id, code })),
    });
  }
}

export function createWorkflow({ clock = () => new Date() } = {}) {
  const now = () => clock().toISOString();

  function createShipment(state, input) {
    const id = shipmentId(input.id);
    if (state.shipments.some((shipment) => shipment.id === id)) {
      throw new WorkflowError(409, `shipment ${id} already exists`);
    }

    const origin = requireText(input.origin, "origin");
    const destination = requireText(input.destination, "destination");
    if (origin.toLocaleLowerCase() === destination.toLocaleLowerCase()) {
      throw new WorkflowError(400, "origin and destination must be different");
    }

    if (input.dependencies !== undefined && !Array.isArray(input.dependencies)) {
      throw new WorkflowError(400, "dependencies must be an array of shipment IDs");
    }
    const dependencies = (input.dependencies ?? []).map((value) => shipmentId(value, "dependency"));
    if (new Set(dependencies).size !== dependencies.length) {
      throw new WorkflowError(400, "dependencies must not contain duplicates");
    }
    if (dependencies.includes(id)) throw new WorkflowError(400, "a shipment cannot depend on itself");
    for (const dependency of dependencies) requireShipment(state, dependency);

    const createdAt = now();
    const shipment = {
      id,
      origin,
      destination,
      dependencies,
      status: "planned",
      route: null,
      carrier: null,
      exceptions: [],
      audit: [],
      createdAt,
      updatedAt: createdAt,
    };
    appendAudit(shipment, "shipment_created", requireText(input.createdBy ?? "system", "createdBy", 120), {
      origin,
      destination,
      dependencies,
    }, now);
    state.shipments.push(shipment);
    return shipment;
  }

  function approveRoute(state, id, input) {
    const shipment = requireShipment(state, id);
    if (shipment.status !== "planned") {
      throw new WorkflowError(409, `route approval requires planned status; shipment is ${shipment.status}`);
    }
    assertNoOpenExceptions(shipment);
    const approvedBy = requireText(input.approvedBy, "approvedBy", 120);
    if (!Array.isArray(input.waypoints) || input.waypoints.length < 2) {
      throw new WorkflowError(400, "waypoints must include at least the origin and destination");
    }
    const waypoints = input.waypoints.map((stop, index) => requireText(stop, `waypoints[${index}]`));
    if (waypoints[0].toLocaleLowerCase() !== shipment.origin.toLocaleLowerCase()
      || waypoints.at(-1).toLocaleLowerCase() !== shipment.destination.toLocaleLowerCase()) {
      throw new WorkflowError(400, "route waypoints must start at the shipment origin and end at its destination");
    }
    const approvedAt = now();
    shipment.route = { waypoints, approvedBy, approvedAt };
    shipment.status = "route_approved";
    appendAudit(shipment, "route_approved", approvedBy, { waypoints }, now);
    return shipment;
  }

  function handoff(state, id, input) {
    const shipment = requireShipment(state, id);
    if (shipment.status !== "route_approved") {
      throw new WorkflowError(409, `carrier handoff requires route_approved status; shipment is ${shipment.status}`);
    }
    assertNoOpenExceptions(shipment);
    const blockedDependencies = shipment.dependencies
      .map((dependencyId) => requireShipment(state, dependencyId))
      .filter((dependency) => dependency.status !== "delivered")
      .map((dependency) => ({ id: dependency.id, status: dependency.status }));
    if (blockedDependencies.length) {
      throw new WorkflowError(409, "carrier handoff is blocked by unfinished dependencies", {
        dependencies: blockedDependencies,
      });
    }

    const carrier = requireText(input.carrier, "carrier", 120);
    const reference = requireText(input.reference, "reference", 120);
    const handedOffAt = now();
    shipment.carrier = { name: carrier, reference, handedOffAt };
    shipment.status = "carrier_handoff";
    appendAudit(shipment, "carrier_handoff", requireText(input.actor ?? carrier, "actor", 120), {
      carrier,
      reference,
    }, now);
    return shipment;
  }

  function advance(state, id, input) {
    const shipment = requireShipment(state, id);
    assertNoOpenExceptions(shipment);
    const actor = requireText(input.actor, "actor", 120);
    const event = input.event;
    const nextStatus = {
      in_transit: "in_transit",
      delivered: "delivered",
    }[event];
    if (!nextStatus) throw new WorkflowError(400, "event must be in_transit or delivered");
    const allowedFrom = event === "in_transit" ? "carrier_handoff" : "in_transit";
    if (shipment.status !== allowedFrom) {
      throw new WorkflowError(409, `${event} requires ${allowedFrom} status; shipment is ${shipment.status}`);
    }
    shipment.status = nextStatus;
    appendAudit(shipment, event, actor, {}, now);
    return shipment;
  }

  function raiseException(state, id, input) {
    const shipment = requireShipment(state, id);
    if (shipment.status === "delivered") {
      throw new WorkflowError(409, "exceptions cannot be opened after delivery");
    }
    const exception = {
      id: requireText(input.id, "id", 80),
      code: requireText(input.code, "code", 80),
      description: requireText(input.description, "description", 1000),
      raisedBy: requireText(input.raisedBy, "raisedBy", 120),
      status: "open",
      createdAt: now(),
      resolvedAt: null,
      resolvedBy: null,
    };
    if (shipment.exceptions.some((item) => item.id === exception.id)) {
      throw new WorkflowError(409, `exception ${exception.id} already exists on shipment ${id}`);
    }
    shipment.exceptions.push(exception);
    appendAudit(shipment, "exception_raised", exception.raisedBy, {
      exceptionId: exception.id,
      code: exception.code,
    }, now);
    return exception;
  }

  function resolveException(state, shipmentIdValue, exceptionId, input) {
    const shipment = requireShipment(state, shipmentIdValue);
    const exception = shipment.exceptions.find((item) => item.id === exceptionId);
    if (!exception) throw new WorkflowError(404, `exception ${exceptionId} was not found`);
    if (exception.status !== "open") throw new WorkflowError(409, `exception ${exceptionId} is already resolved`);
    const resolvedBy = requireText(input.resolvedBy, "resolvedBy", 120);
    exception.status = "resolved";
    exception.resolvedAt = now();
    exception.resolvedBy = resolvedBy;
    appendAudit(shipment, "exception_resolved", resolvedBy, { exceptionId }, now);
    return shipment;
  }

  function gates(state, shipment) {
    const dependencies = shipment.dependencies.map((id) => {
      const dependency = requireShipment(state, id);
      return { id, status: dependency.status, satisfied: dependency.status === "delivered" };
    });
    const exceptionsClear = activeExceptions(shipment).length === 0;
    const routeApproved = shipment.route !== null;
    return {
      routeApproved,
      dependencies,
      exceptionsClear,
      canHandoff: routeApproved && exceptionsClear && dependencies.every((dependency) => dependency.satisfied)
        && shipment.status === "route_approved",
    };
  }

  function listShipments(state) {
    return state.shipments.map((shipment) => ({ ...shipment, gates: gates(state, shipment) }));
  }

  function getShipment(state, id) {
    const shipment = requireShipment(state, id);
    return { ...shipment, gates: gates(state, shipment) };
  }

  return {
    createShipment,
    approveRoute,
    handoff,
    advance,
    raiseException,
    resolveException,
    getShipment,
    listShipments,
  };
}

export { ACTIVE_STATES };
