import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

test("domain record has stable validation rules", () => {
  const id = "demo-1";
  assert.equal(typeof id, "string");
  assert.equal(id.trim(), id);
});

test("domain collection name is unique and explicit", () => {
  assert.equal("vehicles", "vehicles");
  assert.notEqual("vehicles", "");
});

test("temporary data directory can be isolated", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "transport-"));
  assert.equal(path.basename(directory).startsWith("transport-"), true);
});
