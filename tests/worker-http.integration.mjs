import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";

const ORG = "20000000-0000-4000-8000-000000000001";
const OTHER_ORG = "20000000-0000-4000-8000-000000000002";
const EXECUTION = "80000000-0000-4000-8000-000000000003";
const STEP = "a0000000-0000-4000-8000-000000000004";
const SECRET = "ci-only-worker-http-secret-with-at-least-32-characters";

// These HTTP checks intentionally stop before withWorker opens a database transaction.
async function freePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not allocate test port");
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    BIZFLOW_WORKER_SECRET: SECRET,
    BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS: ORG
  },
  stdio: ["ignore", "pipe", "pipe"]
});
let serverOutput = "";
server.stdout.on("data", (chunk) => { serverOutput += chunk.toString(); });
server.stderr.on("data", (chunk) => { serverOutput += chunk.toString(); });

async function waitForServer() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`Next server exited early: ${serverOutput}`);
    try {
      const response = await fetch(baseUrl);
      if (response) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Next server did not become ready: ${serverOutput}`);
}

function endpoint(path) {
  return `${baseUrl}/api/internal/worker/${ORG}/${EXECUTION}/${path}`;
}

try {
  await waitForServer();
  const routes = [
    `steps/${STEP}/start`,
    `steps/${STEP}/complete`,
    `steps/${STEP}/fail`,
    "heartbeat"
  ];

  for (const route of routes) {
    const url = endpoint(route);

    const unauthorized = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}"
    });
    assert.equal(unauthorized.status, 401, `${route}: missing bearer credential must return 401`);

    const forbidden = await fetch(url.replace(`/${ORG}/`, `/${OTHER_ORG}/`), {
      method: "POST",
      headers: {
        authorization: `Bearer ${SECRET}`,
        "content-type": "application/json"
      },
      body: "{}"
    });
    assert.equal(forbidden.status, 403, `${route}: organization outside allowlist must return 403`);

    const invalidJson = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${SECRET}`,
        "content-type": "application/json"
      },
      body: "{"
    });
    assert.equal(invalidJson.status, 400, `${route}: malformed JSON must return 400 before database access`);
  }

  console.log("Worker HTTP integration passed: 401 unauthenticated, 403 out-of-scope tenant, 400 malformed JSON across start/complete/fail/heartbeat.");
} finally {
  server.kill("SIGTERM");
  await Promise.race([
    once(server, "exit"),
    new Promise((resolve) => setTimeout(resolve, 5_000))
  ]);
  if (server.exitCode === null) server.kill("SIGKILL");
}
