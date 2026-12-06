import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Account = { id: string; primary_organization_id: string | null };

async function getWorkspace() {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) return { error: "Unauthorized", status: 401 as const };
  const [account] = await query<Account>`
    SELECT id, primary_organization_id FROM app_users
    WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) return { error: "Workspace setup required", status: 403 as const };
  return { userId: account.id, organizationId: account.primary_organization_id };
}

async function canManage(userId: string, organizationId: string) {
  return withTenant(userId, organizationId, async (client) => {
    const result = await client.query<{ role: string }>(
      "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
      [organizationId, userId]
    );
    return Boolean(result.rows[0] && result.rows[0].role !== "viewer");
  });
}

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validAmount(value: unknown): value is string | number {
  return (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 999999999999.99)
    || (typeof value === "string" && /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(value));
}

export async function GET() {
  try {
    const workspace = await getWorkspace();
    if ("error" in workspace) return NextResponse.json({ error: workspace.error }, { status: workspace.status });
    const data = await withTenant(workspace.userId, workspace.organizationId, async (client) => {
      const [outcomes, plans, totals] = await Promise.all([
        client.query(
          `SELECT o.id, o.action_plan_id, o.period_start, o.period_end, o.currency,
                  o.revenue_amount::text, o.savings_amount::text, o.cost_amount::text,
                  o.evidence_note, o.created_at, p.title AS plan_title
           FROM revenue_outcomes o
           JOIN business_action_plans p
             ON p.id = o.action_plan_id AND p.organization_id = o.organization_id
           WHERE o.organization_id = $1
           ORDER BY o.period_end DESC, o.created_at DESC LIMIT 100`,
          [workspace.organizationId]
        ),
        client.query(
          `SELECT id, title FROM business_action_plans
           WHERE organization_id = $1 AND status = 'completed'
           ORDER BY updated_at DESC LIMIT 100`,
          [workspace.organizationId]
        ),
        client.query(
          `SELECT currency, SUM(revenue_amount)::text AS revenue,
                  SUM(savings_amount)::text AS savings, SUM(cost_amount)::text AS cost,
                  COUNT(*)::int AS measurements
           FROM revenue_outcomes WHERE organization_id = $1
           GROUP BY currency ORDER BY currency`,
          [workspace.organizationId]
        )
      ]);
      return { items: outcomes.rows, eligiblePlans: plans.rows, totals: totals.rows };
    });
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
  } catch {
    return NextResponse.json({ error: "Unable to load measured outcomes." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const workspace = await getWorkspace();
    if ("error" in workspace) return NextResponse.json({ error: workspace.error }, { status: workspace.status });
    if (!await canManage(workspace.userId, workspace.organizationId)) {
      return NextResponse.json({ error: "Your workspace role cannot record outcomes." }, { status: 403 });
    }
    let body: unknown;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    const planId = typeof input.actionPlanId === "string" ? input.actionPlanId : "";
    const periodStart = input.periodStart;
    const periodEnd = input.periodEnd;
    const currency = typeof input.currency === "string" ? input.currency.toUpperCase() : "";
    const revenue = input.revenueAmount ?? "0";
    const savings = input.savingsAmount ?? "0";
    const cost = input.costAmount ?? "0";
    const note = typeof input.evidenceNote === "string" ? input.evidenceNote.trim() : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(planId)
      || !validDate(periodStart) || !validDate(periodEnd) || periodEnd < periodStart
      || !/^[A-Z]{3}$/.test(currency)
      || !validAmount(revenue) || !validAmount(savings) || !validAmount(cost)
      || note.length > 1200) {
      return NextResponse.json({ error: "Check the plan, date range, three-letter currency, amounts, and evidence note." }, { status: 400 });
    }
    const item = await withTenant(workspace.userId, workspace.organizationId, async (client) => {
      const result = await client.query(
        `INSERT INTO revenue_outcomes
          (organization_id, action_plan_id, created_by, period_start, period_end,
           currency, revenue_amount, savings_amount, cost_amount, evidence_note)
         SELECT $1, p.id, $2, $4::date, $5::date, $6, $7::numeric, $8::numeric, $9::numeric, $10
         FROM business_action_plans p
         WHERE p.id = $3 AND p.organization_id = $1 AND p.status = 'completed'
         RETURNING id, action_plan_id, period_start, period_end, currency,
                   revenue_amount::text, savings_amount::text, cost_amount::text, created_at`,
        [workspace.organizationId, workspace.userId, planId, periodStart, periodEnd, currency, String(revenue), String(savings), String(cost), note || null]
      );
      return result.rows[0] ?? null;
    });
    if (!item) return NextResponse.json({ error: "Only a completed action plan in this workspace can receive a measurement." }, { status: 409 });
    return NextResponse.json({ item }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const message = error instanceof Error && error.message.includes("revenue_outcomes_action_plan_id_organization_id_period_start_period_end_key")
      ? "A measurement already exists for this plan and period."
      : "Unable to save this outcome measurement.";
    return NextResponse.json({ error: message }, { status: 409 });
  }
}
