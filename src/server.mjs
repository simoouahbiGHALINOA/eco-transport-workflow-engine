import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const port = Number(process.env.PORT ?? 4173);
const dataDirectory = path.resolve(process.env.ECO_DATA_DIR ?? ".data");
const dataFile = path.join(dataDirectory, "transport-workflow-engine.json");

export async function loadRecords() {
  await mkdir(dataDirectory, { recursive: true });
  try { return JSON.parse(await readFile(dataFile, "utf8")); }
  catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

export async function saveRecords(records) {
  await mkdir(dataDirectory, { recursive: true });
  await writeFile(dataFile + ".tmp", JSON.stringify(records, null, 2), "utf8");
  await import("node:fs/promises").then(({ rename }) => rename(dataFile + ".tmp", dataFile));
}

function send(response, status, body) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  let text = "";
  for await (const chunk of request) text += chunk;
  const value = JSON.parse(text);
  if (typeof value.id !== "string" || !value.id.trim()) throw new Error("id is required");
  if (typeof value.status !== "string" || !value.status.trim()) throw new Error("status is required");
  return { id: value.id.trim(), status: value.status.trim(), createdAt: new Date().toISOString(), ...value };
}

export function createApp() {
  return createServer(async (request, response) => {
    try {
      if (request.method === "GET" && request.url === "/health") return send(response, 200, { status: "ok", service: "eco-transport-workflow-engine" });
      if (request.url === "/vehicles") {
        const records = await loadRecords();
        if (request.method === "GET") return send(response, 200, { records });
        if (request.method === "POST") {
          const record = await readBody(request);
          if (records.some((item) => item.id === record.id)) return send(response, 409, { error: "id already exists" });
          records.push(record);
          await saveRecords(records);
          return send(response, 201, record);
        }
      }
      send(response, 404, { error: "not found" });
    } catch (error) {
      send(response, 400, { error: error instanceof Error ? error.message : "invalid request" });
    }
  });
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1].replace(/\\\\/g, "/")}`) {
  createApp().listen(port, "127.0.0.1", () => console.log("eco-transport-workflow-engine listening on http://127.0.0.1:" + port));
}
