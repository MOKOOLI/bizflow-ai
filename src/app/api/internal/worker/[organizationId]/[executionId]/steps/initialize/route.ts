import { NextRequest, NextResponse } from "next/server";
import { withWorker } from "@/lib/db";
import { getWorkerAuthorizationStatus, getWorkerOrganizationScopeStatus, isWorkerUuid } from "@/lib/worker-auth";
import {
  isSupportedWorkflowTrigger,
  isWorkflowDefinitionV1
} from "@/lib/workflow-definition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ organizationId: string; executionId: string }>;
};

export async function POST(request: NextRequest, context: RouteContext) {
  const authorization = getWorkerAuthorizationStatus(request);
  if (authorization === "not_configured") {
    return NextResponse.json({ error: "Worker is not configured" }, { status: 503 });
  }
  if (authorization !== "authorized") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { organizationId, executionId } = await context.params;
  if (!isWorkerUuid(organizationId) || !isWorkerUuid(executionId)) {
    return NextResponse.json({ error: "Invalid worker resource" }, { status: 400 });
  }

  const organizationScope = getWorkerOrganizationScopeStatus(organizationId);
  if (organizationScope === "not_configured") {
    return NextResponse.json({ error: "Worker organization scope is not configured" }, { status: 503 });
  }
  if (organizationScope !== "allowed") {
    return NextResponse.json({ error: "Worker organization is outside the configured scope" }, { status: 403 });
  }

  let body: { lease_token?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      typeof body.lease_token !== "string" || !isWorkerUuid(body.lease_token)) {
    return NextResponse.json({ error: "Invalid lease token" }, { status: 400 });
  }

  try {
    const initialized = await withWorker(organizationId, async (client) => {
      // Lock the execution row so a concurrent lease transition cannot race
      // initialization. A stale or expired lease is never allowed to seed steps.
      const execution = await client.query<{
        workflow_id: string;
        trigger_type: string;
        definition: unknown;
      }>(
        `SELECT we.workflow_id, w.trigger_type, w.definition
         FROM workflow_executions we
         INNER JOIN workflows w
           ON w.id = we.workflow_id
          AND w.organization_id = we.organization_id
         WHERE we.organization_id = $1
           AND we.id = $2
           AND we.status = 'running'
           AND we.lease_token = $3
           AND we.lease_expires_at > clock_timestamp()
           AND w.status = 'active'
         FOR UPDATE OF we`,
        [organizationId, executionId, body.lease_token]
      );

      if (execution.rowCount !== 1) {
        return { stale: true as const, steps: [] };
      }

      const workflow = execution.rows[0];
      if (!isSupportedWorkflowTrigger(workflow.trigger_type) ||
          !isWorkflowDefinitionV1(workflow.definition)) {
        return { invalid: true as const, steps: [] };
      }

      for (const step of workflow.definition.steps) {
        await client.query(
          `INSERT INTO workflow_execution_steps
             (organization_id, workflow_execution_id, step_key, step_type,
              idempotency_key, status, input_snapshot)
           VALUES ($1, $2, $3, $4, $5, 'pending', '{}'::jsonb)
           ON CONFLICT (organization_id, workflow_execution_id, step_key) DO NOTHING`,
          [
            organizationId,
            executionId,
            step.key,
            step.type,
            `workflow-step:${executionId}:${step.key}`
          ]
        );
      }

      const steps = await client.query<{
        id: string;
        step_key: string;
        step_type: string;
        status: string;
        attempt_count: number;
      }>(
        `SELECT id, step_key, step_type, status, attempt_count
         FROM workflow_execution_steps
         WHERE organization_id = $1 AND workflow_execution_id = $2
         ORDER BY created_at ASC, step_key ASC`,
        [organizationId, executionId]
      );

      return { stale: false as const, steps: steps.rows };
    });

    if ("stale" in initialized && initialized.stale) {
      return NextResponse.json({ error: "Lease is stale or no longer owned" }, { status: 409 });
    }
    if ("invalid" in initialized && initialized.invalid) {
      return NextResponse.json({ error: "Workflow definition is unsupported" }, { status: 422 });
    }

    return NextResponse.json(
      { initialized: true, steps: initialized.steps },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json({ error: "Workflow step initialization failed" }, { status: 500 });
  }
}
