import { createServer } from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WorkflowError, createWorkflow } from "./workflow.mjs";

const BODY_LIMIT = 1024 * 1024;
const DEFAULT_DATA_DIRECTORY = ".data";

function send(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  let text = "";
  for await (const chunk of request) {
    text += chunk;
    if (Buffer.byteLength(text) > BODY_LIMIT) throw new WorkflowError(413, "request body exceeds 1 MiB");
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new WorkflowError(400, "request body must be valid JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new WorkflowError(400, "request body must be a JSON object");
  }
  return body;
}

function responseError(error) {
  if (error instanceof WorkflowError) {
    return {
      status: error.status,
      body: { error: error.message, ...(error.details ? { details: error.details } : {}) },
    };
  }
  console.error(error);
  return { status: 500, body: { error: "internal server error" } };
}

export function createApp({
  dataDirectory = process.env.ECO_DATA_DIR ?? DEFAULT_DATA_DIRECTORY,
  clock,
} = {}) {
  const resolvedDirectory = path.resolve(dataDirectory);
  const dataFile = path.join(resolvedDirectory, "transport-workflow-engine.json");
  const workflow = createWorkflow({ clock });
  let writeQueue = Promise.resolve();

  async function loadState() {
    await mkdir(resolvedDirectory, { recursive: true });
    try {
      const state = JSON.parse(await readFile(dataFile, "utf8"));
      if (!state || !Array.isArray(state.shipments)) throw new Error("invalid persisted workflow state");
      return state;
    } catch (error) {
      if (error.code === "ENOENT") return { shipments: [] };
      throw error;
    }
  }

  async function saveState(state) {
    await mkdir(resolvedDirectory, { recursive: true });
    const temporaryFile = `${dataFile}.tmp`;
    await writeFile(temporaryFile, JSON.stringify(state, null, 2), "utf8");
    await rename(temporaryFile, dataFile);
  }

  function mutate(operation) {
    const result = writeQueue.then(async () => {
      const state = await loadState();
      const response = operation(state);
      await saveState(state);
      return response;
    });
    writeQueue = result.catch(() => {});
    return result;
  }

  async function read(operation) {
    await writeQueue;
    return operation(await loadState());
  }

  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      const pathname = url.pathname;
      if (request.method === "GET" && pathname === "/health") {
        return send(response, 200, { status: "ok", service: "eco-transport-workflow-engine" });
      }
      if (pathname === "/shipments") {
        if (request.method === "GET") return send(response, 200, { shipments: await read(workflow.listShipments) });
        if (request.method === "POST") {
          const body = await readBody(request);
          const created = await mutate((state) => workflow.createShipment(state, body));
          return send(response, 201, created);
        }
        response.setHeader("allow", "GET, POST");
        return send(response, 405, { error: "method not allowed" });
      }

      const match = pathname.match(/^\/shipments\/([^/]+)(?:\/(route-approval|handoff|events|exceptions)(?:\/([^/]+)\/resolve)?)?$/);
      if (!match) return send(response, 404, { error: "not found" });
      let id;
      try {
        id = decodeURIComponent(match[1]);
      } catch {
        return send(response, 400, { error: "invalid shipment ID encoding" });
      }
      const action = match[2];
      if (match[3] && action !== "exceptions") return send(response, 404, { error: "not found" });

      if (request.method === "GET" && !action) {
        return send(response, 200, await read((state) => workflow.getShipment(state, id)));
      }
      if (request.method !== "POST" || !action) {
        response.setHeader("allow", action ? "POST" : "GET, POST");
        return send(response, action ? 405 : 404, { error: action ? "method not allowed" : "not found" });
      }

      const body = await readBody(request);
      const result = await mutate((state) => {
        if (action === "route-approval") return workflow.approveRoute(state, id, body);
        if (action === "handoff") return workflow.handoff(state, id, body);
        if (action === "events") return workflow.advance(state, id, body);
        if (action === "exceptions" && match[3]) {
          return workflow.resolveException(state, id, decodeURIComponent(match[3]), body);
        }
        if (action === "exceptions") return workflow.raiseException(state, id, body);
        throw new WorkflowError(404, "not found");
      });
      return send(response, action === "exceptions" && !match[3] ? 201 : 200, result);
    } catch (error) {
      const failure = responseError(error);
      return send(response, failure.status, failure.body);
    }
  });
}

const entrypoint = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entrypoint === path.resolve(fileURLToPath(import.meta.url))) {
  const port = Number(process.env.PORT ?? 4173);
  createApp().listen(port, "127.0.0.1", () => {
    console.log(`eco-transport-workflow-engine listening on http://127.0.0.1:${port}`);
  });
}
