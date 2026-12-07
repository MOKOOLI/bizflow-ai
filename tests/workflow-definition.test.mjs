import assert from "node:assert/strict";
import test from "node:test";
import {
  isSupportedWorkflowTrigger,
  isWorkflowDefinitionV1
} from "../src/lib/workflow-definition.ts";

const validDefinition = {
  schema_version: 1,
  approval_required: true,
  outbound_enabled: false,
  attribution_window_hours: 72,
  steps: [
    { key: "prepare_recovery_draft", type: "prepare_recovery_draft" },
    { key: "request_human_approval", type: "request_human_approval" }
  ]
};

test("accepts the supported, approval-gated recovery workflow definition", () => {
  assert.equal(isSupportedWorkflowTrigger("commerce.checkout_abandoned"), true);
  assert.equal(isWorkflowDefinitionV1(validDefinition), true);
});

test("rejects unknown schema versions and unknown top-level properties", () => {
  assert.equal(isWorkflowDefinitionV1({ ...validDefinition, schema_version: 2 }), false);
  assert.equal(isWorkflowDefinitionV1({ ...validDefinition, execute: true }), false);
});

test("fails closed for unapproved outbound actions and unknown step types", () => {
  assert.equal(isWorkflowDefinitionV1({ ...validDefinition, outbound_enabled: true }), false);
  assert.equal(isWorkflowDefinitionV1({
    ...validDefinition,
    steps: [{ key: "send_email", type: "send_email" }]
  }), false);
});

test("rejects duplicate or malformed step keys and invalid attribution windows", () => {
  assert.equal(isWorkflowDefinitionV1({
    ...validDefinition,
    steps: [
      { key: "same_step", type: "prepare_recovery_draft" },
      { key: "same_step", type: "request_human_approval" }
    ]
  }), false);
  assert.equal(isWorkflowDefinitionV1({ ...validDefinition, attribution_window_hours: 0 }), false);
  assert.equal(isWorkflowDefinitionV1({ ...validDefinition, attribution_window_hours: 721 }), false);
});

test("rejects a reordered or incomplete version-one step sequence", () => {
  assert.equal(isWorkflowDefinitionV1({
    ...validDefinition,
    steps: [...validDefinition.steps].reverse()
  }), false);
  assert.equal(isWorkflowDefinitionV1({
    ...validDefinition,
    steps: [validDefinition.steps[0]]
  }), false);
});

test("rejects unknown workflow triggers", () => {
  assert.equal(isSupportedWorkflowTrigger("commerce.order_paid"), false);
  assert.equal(isSupportedWorkflowTrigger(null), false);
});
