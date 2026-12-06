"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";

const allowedConsent = new Set(["unknown", "granted", "denied", "withdrawn"]);

export async function createCustomer(formData: FormData) {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) redirect("/auth/sign-in");

  const fullName = String(formData.get("fullName") ?? "").trim().slice(0, 120);
  const emailInput = String(formData.get("email") ?? "").trim().toLowerCase();
  const phoneInput = String(formData.get("phone") ?? "").trim();
  const consentInput = String(formData.get("marketingConsent") ?? "unknown");
  const consentConfirmed = formData.get("consentConfirmed") === "on";
  const email = emailInput || null;
  const phone = phoneInput || null;

  if (!fullName && !email && !phone) throw new Error("Add at least a name, email, or phone number.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
  if (phone && !/^\+[1-9]\d{7,14}$/.test(phone)) throw new Error("Use international phone format, for example +14155550123.");
  if (!allowedConsent.has(consentInput)) throw new Error("Invalid consent status.");
  if (consentInput === "granted" && !consentConfirmed) throw new Error("Confirm that explicit marketing permission has been documented before recording an opt-in.");

  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) redirect("/onboarding");

  const result = await withTenant(account.id, account.primary_organization_id, async (client) => {
    const membership = await client.query<{ role: string }>(
      "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
      [account.primary_organization_id, account.id]
    );
    if (!["owner", "admin", "operator"].includes(membership.rows[0]?.role ?? "")) {
      throw new Error("Your workspace role cannot create customer records.");
    }

    const duplicate = await client.query(
      `SELECT id FROM customers
       WHERE ($1::text IS NOT NULL AND email_normalized = $1)
          OR ($2::text IS NOT NULL AND phone_e164 = $2)
       LIMIT 1`,
      [email, phone]
    );
    if (duplicate.rowCount) return "duplicate";

    const inserted = await client.query<{ id: string }>(
      `INSERT INTO customers
        (organization_id, full_name, email_normalized, phone_e164, marketing_consent, consent_recorded_at)
       VALUES ($1, $2, $3, $4, $5, CASE WHEN $5 = 'unknown' THEN NULL ELSE now() END)
       RETURNING id`,
      [account.primary_organization_id, fullName || null, email, phone, consentInput]
    );
    await client.query(
      `INSERT INTO audit_logs (organization_id, actor_user_id, action, target_type, target_id, outcome, metadata)
       VALUES ($1, $2, 'customer.created', 'customer', $3, 'success', $4::jsonb)`,
      [account.primary_organization_id, account.id, inserted.rows[0].id, JSON.stringify({ source: "manual_entry", consent: consentInput, consent_confirmed_by_operator: consentConfirmed })]
    );
    return "created";
  });

  revalidatePath("/customers");
  redirect(result === "duplicate" ? "/customers?duplicate=1" : "/customers?created=1");
}
