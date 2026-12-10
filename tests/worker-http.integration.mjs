import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";

const ORG = "20000000-0000-4000-8000-000000000001";
const OTHER_ORG = "20000000-0000-4000-8000-000000000002";
const EXECUTION = "80000000-0000-4000-8000-000000000003";
const STEP = "a0000000-0000-4000-8000-000000000004";
const LEASE = "d0000000-0000-4000-8000-000000000003";
const SECRET = "ci-only-worker-http-secret-with-at-least-32-characters";

async function freePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not allocate test port");
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

function runSql(sql) {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for DB-backed worker HTTP integration tests");
  execFileSync("psql", [process.env.DATABASE_URL, "-v", "ON_ERROR_STOP=1", "-c", sql], { stdio: "pipe" });
}

function resetFixture({ stepStatus = "running", stepType = "prepare_recovery_draft", expired = false } = {}) {
  const expiry = expired ? "now() - interval '1 minute'" : "now() + interval '5 minutes'";
  const stepLease = stepStatus === "pending" ? "NULL" : `'${LEASE}'::uuid`;
  const attemptCount = stepStatus === "pending" ? 0 : 1;
  runSql(`
    UPDATE workflow_executions
    SET status = 'running', lease_token = '${LEASE}'::uuid,
        lease_expires_at = ${expiry}, attempt_count = 1
    WHERE organization_id = '${ORG}'::uuid AND id = '${EXECUTION}'::uuid;
    UPDATE workflow_execution_steps
    SET status = '${stepStatus}', step_type = '${stepType}', attempt_count = ${attemptCount},
        lease_token = ${stepLease},
        started_at = CASE WHEN '${stepStatus}' = 'running' THEN now() ELSE NULL END,
        finished_at = NULL, error_code = NULL, error_message = NULL, updated_at = now()
    WHERE organization_id = '${ORG}'::uuid
      AND workflow_execution_id = '${EXECUTION}'::uuid
      AND id = '${STEP}'::uuid;
  `);
}

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    BIZFLOW_WORKER_SECRET: SECRET,
    BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS: ORG,
    DATABASE_DRIVER: "pg"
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
      await fetch(baseUrl);
      return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Next server did not become ready: ${serverOutput}`);
}

function endpoint(path, organizationId = ORG) {
  return `${baseUrl}/api/internal/worker/${organizationId}/${EXECUTION}/${path}`;
}

async function post(path, body, { token = SECRET, organizationId = ORG } = {}) {
  return fetch(endpoint(path, organizationId), {
    method: "POST",
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      "content-type": "application/json"
    },
    body: typeof body === "string" ? body : JSON.stringify(body)
  });
}

try {
  await waitForServer();
  const routes = [
    `steps/${STEP}/start`,
    `steps/${STEP}/complete`,
    `steps/${STEP}/fail`,
    "heartbeat"
  ];

  // Authentication, tenant allowlist and request parsing are checked over real HTTP.
  for (const route of routes) {
    const unauthorized = await post(route, {}, { token: null });
    assert.equal(unauthorized.status, 401, `${route}: missing bearer credential must return 401`);

    const forbidden = await post(route, {}, { organizationId: OTHER_ORG });
    assert.equal(forbidden.status, 403, `${route}: organization outside allowlist must return 403`);

    const invalidJson = await post(route, "{");
    assert.equal(invalidJson.status, 400, `${route}: malformed JSON must return 400 before database access`);
  }

  // A mismatched step key/type pair must stay outside the worker execution plane.
  resetFixture({ stepStatus: "pending", stepType: "request_human_approval" });
  const mismatchedStart = await post(`steps/${STEP}/start`, { lease_token: LEASE });
  assert.equal(mismatchedStart.status, 409, "worker must reject draft key paired with human-approval type");

  resetFixture({ stepStatus: "running", stepType: "request_human_approval" });
  const mismatchedComplete = await post(`steps/${STEP}/complete`, { lease_token: LEASE });
  assert.equal(mismatchedComplete.status, 409, "worker must not complete a mismatched step type");
  const mismatchedFail = await post(`steps/${STEP}/fail`, {
    lease_token: LEASE,
    error_code: "TEMPORARY_FAILURE"
  });
  assert.equal(mismatchedFail.status, 409, "worker must not fail a mismatched step type");

  // The CI fixture is isolated PostgreSQL data created by postgres-rls.integration.sql.
  // Exercise the real Next route -> withWorker transaction -> PostgreSQL path.
  resetFixture({ stepStatus: "pending" });
  const heartbeat = await post("heartbeat", { lease_token: LEASE });
  assert.equal(heartbeat.status, 200, `current live lease must renew its heartbeat; server output:\n${serverOutput}`);
  const heartbeatBody = await heartbeat.json();
  assert.equal(heartbeatBody.renewed, true);

  const start = await post(`steps/${STEP}/start`, { lease_token: LEASE });
  assert.equal(start.status, 200, "valid live lease must start the pending step");
  const startBody = await start.json();
  assert.equal(startBody.started, true);
  assert.equal(startBody.step.status, "running");
  assert.equal(startBody.step.attempt_count, 1);

  const duplicateStart = await post(`steps/${STEP}/start`, { lease_token: LEASE });
  assert.equal(duplicateStart.status, 409, "same live lease must not start an already-running step twice");

  const complete = await post(`steps/${STEP}/complete`, { lease_token: LEASE });
  assert.equal(complete.status, 200, "current live lease must complete its running step");
  const completeBody = await complete.json();
  assert.equal(completeBody.completed, true);
  assert.equal(completeBody.step.status, "succeeded");

  const duplicateComplete = await post(`steps/${STEP}/complete`, { lease_token: LEASE });
  assert.equal(duplicateComplete.status, 409, "a completed step must not be completed twice");

  resetFixture({ stepStatus: "running" });
  const failed = await post(`steps/${STEP}/fail`, {
    lease_token: LEASE,
    error_code: "TEMPORARY_FAILURE"
  });
  assert.equal(failed.status, 200, "current live lease must be able to fail its running step");
  const failedBody = await failed.json();
  assert.equal(failedBody.failed, true);
  assert.equal(failedBody.retryable, true);
  assert.equal(failedBody.step.status, "failed");
  assert.equal(failedBody.step.error_message, undefined, "response must not expose arbitrary error detail");

  // Expiry is enforced by PostgreSQL predicates, not merely by request validation.
  resetFixture({ stepStatus: "running", expired: true });
  const expiredStart = await post(`steps/${STEP}/start`, { lease_token: LEASE });
  assert.equal(expiredStart.status, 409, "expired execution lease must reject step start");
  const expiredComplete = await post(`steps/${STEP}/complete`, { lease_token: LEASE });
  assert.equal(expiredComplete.status, 409, "expired execution lease must reject step completion");
  const expiredFail = await post(`steps/${STEP}/fail`, {
    lease_token: LEASE,
    error_code: "TEMPORARY_FAILURE"
  });
  assert.equal(expiredFail.status, 409, "expired execution lease must reject step failure");
  const expiredHeartbeat = await post("heartbeat", { lease_token: LEASE });
  assert.equal(expiredHeartbeat.status, 409, "expired execution lease must reject heartbeat renewal");

  console.log("Worker HTTP integration passed: auth/tenant/body guards plus DB-backed heartbeat renewal, start, duplicate-start fence, completion, duplicate-completion fence, safe failure transition, and expired-lease rejection for start/complete/fail/heartbeat.");
} finally {
  if (process.env.DATABASE_URL) {
    try { resetFixture({ stepStatus: "running" }); }
    catch (error) { console.error("Could not restore the canonical CI worker fixture:", error); }
  }
  server.kill("SIGTERM");
  await Promise.race([
    once(server, "exit"),
    new Promise((resolve) => setTimeout(resolve, 5_000))
  ]);
  if (server.exitCode === null) server.kill("SIGKILL");
}
