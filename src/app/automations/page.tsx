import Link from "next/link";
import { redirect } from "next/navigation";
import { Activity, ArrowUpRight, Bot, Clock3, Workflow, Zap } from "lucide-react";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";
import { buildWorkflowDryRunReport, type DryRunStep } from "@/lib/workflow-dry-run";


export const dynamic = "force-dynamic";

type ExecutionStatus = "queued" | "running" | "waiting_approval" | "succeeded" | "failed" | "cancelled";

const statusStyles: Record<ExecutionStatus, string> = {
  queued: "border-sky-300/20 bg-sky-300/[0.06] text-sky-200",
  running: "border-cyan-300/20 bg-cyan-300/[0.06] text-cyan-200",
  waiting_approval: "border-amber-300/20 bg-amber-300/[0.06] text-amber-200",
  succeeded: "border-emerald-300/20 bg-emerald-300/[0.06] text-emerald-200",
  failed: "border-rose-300/20 bg-rose-300/[0.06] text-rose-200",
  cancelled: "border-white/10 bg-white/[0.04] text-slate-400"
};

function statusLabel(status: string) {
  return status.replaceAll("_", " ");
}

export default async function AutomationsPage() {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) redirect("/auth/sign-in");
  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) redirect("/onboarding");

  const data = await withTenant(account.id, account.primary_organization_id, async (client) => {
    const result = await client.query<{
      id: string;
      name: string;
      description: string | null;
      trigger_type: string;
      status: string;
      updated_at: string;
    }>(
      "SELECT id, name, description, trigger_type, status, updated_at FROM workflows ORDER BY updated_at DESC LIMIT 50"
    );
    const approvals = await client.query<{ total: string }>(
      "SELECT count(*)::text AS total FROM approval_requests WHERE status = 'pending'"
    );
    const executionCounts = await client.query<{
      queued: string;
      running: string;
      waiting_approval: string;
      succeeded: string;
      failed: string;
      cancelled: string;
    }>(
      `SELECT
         count(*) FILTER (WHERE status = 'queued')::text AS queued,
         count(*) FILTER (WHERE status = 'running')::text AS running,
         count(*) FILTER (WHERE status = 'waiting_approval')::text AS waiting_approval,
         count(*) FILTER (WHERE status = 'succeeded')::text AS succeeded,
         count(*) FILTER (WHERE status = 'failed')::text AS failed,
         count(*) FILTER (WHERE status = 'cancelled')::text AS cancelled
       FROM workflow_executions`
    );
    const recentExecutions = await client.query<{
      id: string;
      workflow_name: string;
      status: ExecutionStatus;
      attempt_count: number;
      error_code: string | null;
      created_at: string;
      finished_at: string | null;
      workflow_status: string;
      trigger_type: string;
      definition: unknown;
    }>(
      `SELECT we.id, w.name AS workflow_name, we.status, we.attempt_count,
              we.error_code, we.created_at, we.finished_at,
              w.status AS workflow_status, w.trigger_type, w.definition
       FROM workflow_executions we
       INNER JOIN workflows w
         ON w.id = we.workflow_id AND w.organization_id = we.organization_id
       ORDER BY we.created_at DESC
       LIMIT 12`
    );
    const executionIds = recentExecutions.rows.map((run) => run.id);
    const stepRows = executionIds.length
      ? await client.query<DryRunStep & { workflow_execution_id: string }>(
          `SELECT workflow_execution_id, id, step_key, step_type, status, attempt_count, max_attempts
           FROM workflow_execution_steps
           WHERE organization_id = $1 AND workflow_execution_id = ANY($2::uuid[])
           ORDER BY created_at ASC, step_key ASC`,
          [account.primary_organization_id, executionIds]
        )
      : { rows: [] as Array<DryRunStep & { workflow_execution_id: string }> };
    const stepsByExecution = new Map<string, DryRunStep[]>();
    for (const step of stepRows.rows) {
      const current = stepsByExecution.get(step.workflow_execution_id) ?? [];
      current.push(step);
      stepsByExecution.set(step.workflow_execution_id, current);
    }
    const dryRunReports = recentExecutions.rows.map((run) => ({
      executionId: run.id,
      workflowName: run.workflow_name,
      report: buildWorkflowDryRunReport({
        executionStatus: run.status,
        workflowStatus: run.workflow_status,
        triggerType: run.trigger_type,
        definition: run.definition,
        steps: stepsByExecution.get(run.id) ?? []
      })
    }));
    const counts = executionCounts.rows[0];
    return {
      workflows: result.rows,
      pendingApprovals: Number(approvals.rows[0]?.total ?? 0),
      executionCounts: {
        queued: Number(counts?.queued ?? 0),
        running: Number(counts?.running ?? 0),
        waitingApproval: Number(counts?.waiting_approval ?? 0),
        succeeded: Number(counts?.succeeded ?? 0),
        failed: Number(counts?.failed ?? 0),
        cancelled: Number(counts?.cancelled ?? 0)
      },
      recentExecutions: recentExecutions.rows,
      dryRunReports
    };
  });
  const workflows = data.workflows;
  const totalExecutions = Object.values(data.executionCounts).reduce((sum, value) => sum + value, 0);

  return (
    <main className="min-h-screen px-5 py-7 sm:px-8 lg:px-10">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="eyebrow mb-2">REVENUE WORKFLOWS</div>
            <h1 className="text-3xl font-semibold tracking-tight text-white">Automations</h1>
            <p className="mt-2 text-sm text-slate-500">Build reliable follow-ups with approvals, retries, and measurable outcomes.</p>
          </div>
          <span className="rounded-full border border-amber-300/20 bg-amber-300/[0.06] px-3 py-1.5 text-[10px] font-medium text-amber-200">
            EXECUTION DISPATCH IN DEVELOPMENT
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="surface rounded-2xl p-5">
            <div className="mb-3 text-xs text-slate-400">Total workflows</div>
            <div className="text-3xl font-semibold text-white">{workflows.length}</div>
            <div className="mt-2 text-[10px] text-slate-600">Stored in this workspace</div>
          </div>
          <div className="surface rounded-2xl p-5">
            <div className="mb-3 text-xs text-slate-400">Active workflows</div>
            <div className="text-3xl font-semibold text-white">{workflows.filter((item) => item.status === "active").length}</div>
            <div className="mt-2 text-[10px] text-slate-600">Enabled workflow definitions</div>
          </div>
          <div className="surface rounded-2xl p-5">
            <div className="mb-3 text-xs text-slate-400">Pending approvals</div>
            <div className="text-3xl font-semibold text-white">{data.pendingApprovals}</div>
            <div className="mt-2 text-[10px] text-slate-600"><Link href="/opportunities" className="text-emerald-300 hover:underline">Review approvals</Link></div>
          </div>
          <div className="surface rounded-2xl p-5">
            <div className="mb-3 text-xs text-slate-400">Execution records</div>
            <div className="text-3xl font-semibold text-white">{totalExecutions}</div>
            <div className="mt-2 text-[10px] text-slate-600">All statuses in this workspace</div>
          </div>
        </div>

        <section className="surface mt-5 rounded-2xl p-5">
          <div className="mb-4 flex items-center gap-2">
            <Activity size={16} className="text-emerald-200" />
            <h2 className="text-sm font-semibold text-slate-100">Execution health</h2>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {([
              ["Queued", data.executionCounts.queued, "text-sky-200"],
              ["Running", data.executionCounts.running, "text-cyan-200"],
              ["Awaiting approval", data.executionCounts.waitingApproval, "text-amber-200"],
              ["Succeeded", data.executionCounts.succeeded, "text-emerald-200"],
              ["Failed", data.executionCounts.failed, "text-rose-200"],
              ["Cancelled", data.executionCounts.cancelled, "text-slate-300"]
            ] as const).map(([label, count, color]) => (
              <div key={label} className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
                <div className="text-[10px] text-slate-500">{label}</div>
                <div className={`mt-2 text-2xl font-semibold ${color}`}>{count}</div>
              </div>
            ))}
          </div>
          <p className="mt-4 text-[10px] leading-5 text-slate-500">
            This view reports persisted execution state. Automatic dispatch and retries remain disabled until a tenant-isolated worker is deployed; no customer messages are sent from this page.
          </p>
        </section>

        <section className="surface mt-5 overflow-hidden rounded-2xl">
          <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Recent execution activity</h2>
              <p className="mt-1 text-[10px] text-slate-500">Latest 12 workflow runs in this workspace</p>
            </div>
            <span className="text-[10px] text-slate-500">{data.recentExecutions.length} records</span>
          </div>
          {data.recentExecutions.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <Activity size={20} className="mx-auto mb-3 text-slate-600" />
              <p className="text-xs text-slate-400">No execution activity yet</p>
              <p className="mt-1 text-[10px] text-slate-600">Workflow runs will appear here as commerce events are processed.</p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {data.recentExecutions.map((run) => (
                <div key={run.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.04] text-slate-300"><Zap size={15} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-slate-200">{run.workflow_name}</div>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-500">
                      <span>Attempt {run.attempt_count}</span>
                      {run.error_code ? <span className="text-rose-300">{run.error_code}</span> : null}
                      <span>{new Date(run.created_at).toLocaleString()}</span>
                    </div>
                  </div>
                  <span className={`rounded-full border px-2.5 py-1 text-[10px] capitalize ${statusStyles[run.status]}`}>{statusLabel(run.status)}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="surface mt-5 overflow-hidden rounded-2xl">
          <div className="border-b border-white/[0.07] px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-100">Workflow dry-run inspection</h2>
            <p className="mt-1 text-[10px] text-slate-500">Read-only readiness checks for the latest execution records</p>
          </div>
          {data.dryRunReports.length === 0 ? (
            <p className="px-5 py-8 text-center text-xs text-slate-500">Dry-run reports will appear when workflow executions exist.</p>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {data.dryRunReports.map(({ executionId, workflowName, report }) => (
                <div key={executionId} className="px-5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-200">{workflowName}</div>
                      <div className="mt-1 font-mono text-[10px] text-slate-600">{executionId}</div>
                    </div>
                    <span className={`rounded-full border px-2.5 py-1 text-[10px] ${report.valid ? "border-emerald-300/20 bg-emerald-300/[0.06] text-emerald-200" : "border-amber-300/20 bg-amber-300/[0.06] text-amber-200"}`}>{statusLabel(report.decision)}</span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-500">
                    <span>Next stage: {report.next_step ?? "None"}</span>
                    <span>Steps: {report.steps.length}</span>
                    <span>{report.valid ? "No blockers detected" : `${report.blockers.length} blocker(s)`}</span>
                  </div>
                  {report.blockers.length > 0 ? (
                    <ul className="mt-2 space-y-1 text-[10px] text-amber-200/80">
                      {report.blockers.slice(0, 3).map((blocker) => <li key={blocker}>• {blocker}</li>)}
                    </ul>
                  ) : null}
                  {report.decision === "human_gate" ? <p className="mt-2 text-[10px] text-amber-200">Human approval remains mandatory before this workflow can proceed.</p> : null}
                </div>
              ))}
            </div>
          )}
          <p className="border-t border-white/[0.06] px-5 py-3 text-[10px] leading-5 text-slate-500">
            Inspection only: no database writes, provider calls, customer contact, or approval bypass. This dashboard never exposes the worker secret.
          </p>
        </section>

        <section className="surface mt-5 overflow-hidden rounded-2xl">
          <div className="border-b border-white/[0.07] px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-100">Workflow library</h2>
            <p className="mt-1 text-[10px] text-slate-500">Live records from your workspace database</p>
          </div>
          {workflows.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-16 text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03] text-emerald-200"><Workflow size={23}/></div>
              <h3 className="text-sm font-semibold text-slate-200">No workflows created yet</h3>
              <p className="mt-2 max-w-md text-xs leading-6 text-slate-500">We’re starting with one high-value workflow: an approved, consent-aware follow-up for abandoned checkouts. It will go live after the first commerce event source is connected.</p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <Link href="/integrations" className="inline-flex items-center gap-2 rounded-lg bg-emerald-300 px-4 py-2.5 text-xs font-semibold text-[#071411]">Connect commerce data <ArrowUpRight size={13}/></Link>
                <span className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2.5 text-xs text-slate-400"><Clock3 size={13}/> Approval controls planned</span>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {workflows.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-300/[0.08] text-emerald-200"><Bot size={16}/></div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-slate-200">{item.name}</div>
                    <div className="mt-1 text-[10px] text-slate-500">{item.description || item.trigger_type}</div>
                  </div>
                  <span className="rounded-full border border-white/[0.08] px-2.5 py-1 text-[10px] text-slate-400">{item.status}</span>
                  <span className="text-[10px] text-slate-600">{new Date(item.updated_at).toLocaleDateString()}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
