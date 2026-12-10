import assert from "node:assert/strict";
import test from "node:test";
import {
  getWorkerAuthorizationStatus,
  getWorkerOrganizationScopeStatus,
  isWorkerUuid
} from "../src/lib/worker-auth.ts";

const SECRET = "test-only-worker-secret-with-at-least-32-characters";
const ORG = "20000000-0000-4000-8000-000000000001";
const OTHER_ORG = "20000000-0000-4000-8000-000000000002";

function withEnv(values, callback) {
  const previous = new Map(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return callback();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const request = (authorization) => new Request("http://localhost/internal/worker", {
  headers: authorization ? { authorization } : {}
});

test("worker authentication fails closed when the secret is missing or too short", () => {
  withEnv({ BIZFLOW_WORKER_SECRET: undefined }, () => {
    assert.equal(getWorkerAuthorizationStatus(request()), "not_configured");
  });
  withEnv({ BIZFLOW_WORKER_SECRET: "short-secret" }, () => {
    assert.equal(getWorkerAuthorizationStatus(request("Bearer short-secret")), "not_configured");
  });
});

test("worker authentication rejects missing, malformed, and incorrect bearer credentials", () => {
  withEnv({ BIZFLOW_WORKER_SECRET: SECRET }, () => {
    assert.equal(getWorkerAuthorizationStatus(request()), "unauthorized");
    assert.equal(getWorkerAuthorizationStatus(request(SECRET)), "unauthorized");
    assert.equal(getWorkerAuthorizationStatus(request("Bearer wrong-secret")), "unauthorized");
  });
});

test("worker authentication accepts only the configured bearer secret", () => {
  withEnv({ BIZFLOW_WORKER_SECRET: SECRET }, () => {
    assert.equal(getWorkerAuthorizationStatus(request(`Bearer ${SECRET}`)), "authorized");
  });
});

test("organization scope fails closed when missing or malformed", () => {
  withEnv({ BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS: undefined }, () => {
    assert.equal(getWorkerOrganizationScopeStatus(ORG), "not_configured");
  });
  withEnv({ BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS: `${ORG},not-a-uuid` }, () => {
    assert.equal(getWorkerOrganizationScopeStatus(ORG), "not_configured");
  });
});

test("organization scope allows only explicitly listed tenant UUIDs", () => {
  withEnv({ BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS: ` ${ORG.toUpperCase()} , ${OTHER_ORG} ` }, () => {
    assert.equal(getWorkerOrganizationScopeStatus(ORG), "allowed");
    assert.equal(getWorkerOrganizationScopeStatus(OTHER_ORG), "allowed");
    assert.equal(getWorkerOrganizationScopeStatus("20000000-0000-4000-8000-000000000003"), "forbidden");
  });
});

test("worker UUID validation rejects malformed identifiers", () => {
  assert.equal(isWorkerUuid(ORG), true);
  assert.equal(isWorkerUuid("not-a-uuid"), false);
  assert.equal(isWorkerUuid("20000000-0000-4000-8000-00000000000z"), false);
});
