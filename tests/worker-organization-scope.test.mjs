import assert from "node:assert/strict";
import test from "node:test";
import { getWorkerOrganizationScopeStatus } from "../src/lib/worker-auth.ts";

const firstOrganization = "11111111-1111-4111-8111-111111111111";
const secondOrganization = "22222222-2222-4222-8222-222222222222";

function withOrganizationAllowlist(value, run) {
  const previous = process.env.BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS;
  if (value === undefined) {
    delete process.env.BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS;
  } else {
    process.env.BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS = value;
  }

  try {
    run();
  } finally {
    if (previous === undefined) {
      delete process.env.BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS;
    } else {
      process.env.BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS = previous;
    }
  }
}

test("worker organization scope fails closed when the allowlist is absent or empty", () => {
  withOrganizationAllowlist(undefined, () => {
    assert.equal(getWorkerOrganizationScopeStatus(firstOrganization), "not_configured");
  });
  withOrganizationAllowlist("", () => {
    assert.equal(getWorkerOrganizationScopeStatus(firstOrganization), "not_configured");
  });
});

test("worker organization scope accepts only explicitly listed organizations", () => {
  withOrganizationAllowlist(` ${firstOrganization.toUpperCase()} , ${secondOrganization} `, () => {
    assert.equal(getWorkerOrganizationScopeStatus(firstOrganization), "allowed");
    assert.equal(getWorkerOrganizationScopeStatus(secondOrganization), "allowed");
    assert.equal(
      getWorkerOrganizationScopeStatus("33333333-3333-4333-8333-333333333333"),
      "forbidden"
    );
  });
});

test("worker organization scope rejects the entire allowlist when any entry is malformed", () => {
  withOrganizationAllowlist(`${firstOrganization},not-a-uuid`, () => {
    assert.equal(getWorkerOrganizationScopeStatus(firstOrganization), "not_configured");
  });
  withOrganizationAllowlist(" , ", () => {
    assert.equal(getWorkerOrganizationScopeStatus(firstOrganization), "not_configured");
  });
});

test("worker organization scope does not authorize malformed organization identifiers", () => {
  withOrganizationAllowlist(firstOrganization, () => {
    assert.equal(getWorkerOrganizationScopeStatus("not-a-uuid"), "forbidden");
  });
});
