import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import {
  getWorkerAuthorizationStatus,
  getWorkerOrganizationScopeStatus,
  isWorkerUuid
} from "../src/lib/worker-auth.ts";

const originalSecret = process.env.BIZFLOW_WORKER_SECRET;
const originalAllowlist = process.env.BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS;
const organizationA = "123e4567-e89b-42d3-a456-426614174000";
const organizationB = "223e4567-e89b-42d3-a456-426614174000";

afterEach(() => {
  if (originalSecret === undefined) delete process.env.BIZFLOW_WORKER_SECRET;
  else process.env.BIZFLOW_WORKER_SECRET = originalSecret;

  if (originalAllowlist === undefined) delete process.env.BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS;
  else process.env.BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS = originalAllowlist;
});

test("worker organization allowlist fails closed when missing or blank", () => {
  delete process.env.BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS;
  assert.equal(getWorkerOrganizationScopeStatus(organizationA), "not_configured");

  process.env.BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS = "   ";
  assert.equal(getWorkerOrganizationScopeStatus(organizationA), "not_configured");
});

test("worker organization allowlist rejects malformed entries as a whole", () => {
  process.env.BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS = `${organizationA},not-a-uuid`;
  assert.equal(getWorkerOrganizationScopeStatus(organizationA), "not_configured");

  process.env.BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS = `${organizationA},`;
  assert.equal(getWorkerOrganizationScopeStatus(organizationA), "not_configured");
});

test("worker organization allowlist permits only explicit UUIDs and compares case-insensitively", () => {
  process.env.BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS = ` ${organizationA.toUpperCase()} , ${organizationB} `;
  assert.equal(getWorkerOrganizationScopeStatus(organizationA), "allowed");
  assert.equal(getWorkerOrganizationScopeStatus(organizationB), "allowed");
  assert.equal(getWorkerOrganizationScopeStatus("323e4567-e89b-42d3-a456-426614174000"), "forbidden");
});

test("worker UUID validation rejects malformed and non-canonical identifiers", () => {
  assert.equal(isWorkerUuid(organizationA), true);
  assert.equal(isWorkerUuid("not-a-uuid"), false);
  assert.equal(isWorkerUuid("00000000-0000-0000-0000-000000000000"), false);
});

test("worker authorization fails closed for missing or weak secrets", () => {
  delete process.env.BIZFLOW_WORKER_SECRET;
  const request = { headers: new Headers({ authorization: "Bearer any-value" }) };
  assert.equal(getWorkerAuthorizationStatus(request), "not_configured");

  process.env.BIZFLOW_WORKER_SECRET = "too-short";
  assert.equal(getWorkerAuthorizationStatus(request), "not_configured");
});

test("worker authorization requires the exact bearer secret", () => {
  process.env.BIZFLOW_WORKER_SECRET = "a".repeat(48);
  const valid = { headers: new Headers({ authorization: `Bearer ${process.env.BIZFLOW_WORKER_SECRET}`) };
  const invalid = { headers: new Headers({ authorization: `Bearer ${"b".repeat(48)}`) };
  const missing = { headers: new Headers() };

  assert.equal(getWorkerAuthorizationStatus(valid), "authorized");
  assert.equal(getWorkerAuthorizationStatus(invalid), "unauthorized");
  assert.equal(getWorkerAuthorizationStatus(missing), "unauthorized");
});
