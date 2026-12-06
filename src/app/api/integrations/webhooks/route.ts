import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";
import { encryptSecret, newWebhookSecret } from "@/lib/integrations/crypto";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const requestOrigin = request.headers.get("origin");
  const appOrigin = new URL(request.url).origin;
  if (!requestOrigin || requestOrigin !== appOrigin) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }

  const raw = await request.text();
  if (raw.length > 2048) {
    return NextResponse.json({ error: "Request too large" }, { status: 413 });
  }

  let name = "";
  try {
    const body = JSON.parse(raw) as { name?: unknown };
    name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (name.length < 2) {
    return NextResponse.json({ error: "Connection name must contain at least 2 characters" }, { status: 400 });
  }

  const { data: session } = await auth.getSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) {
    return NextResponse.json({ error: "Create a workspace before connecting a store" }, { status: 409 });
  }

  const connectionId = randomUUID();
  const secret = newWebhookSecret();
  const encryptedSecret = encryptSecret(secret);

  await withTenant(account.id, account.primary_organization_id, async (client) => {
    await client.query(
      `INSERT INTO store_connections
        (id, organization_id, provider, display_name, status, credential_ciphertext, credential_key_version, scopes)
       VALUES ($1, $2, 'custom_webhook', $3, 'pending', $4, 'v1', ARRAY['orders','customers'])`,
      [connectionId, account.primary_organization_id, name, encryptedSecret]
    );
  });

  const webhookUrl = `${appOrigin}/api/webhooks/commerce/${account.primary_organization_id}/${connectionId}`;
  return NextResponse.json({
    id: connectionId,
    name,
    provider: "custom_webhook",
    status: "pending",
    webhookUrl,
    secret,
    secretShownOnce: true,
    supportedSignatures: ["Shopify X-Shopify-Hmac-Sha256", "WooCommerce X-WC-Webhook-Signature"]
  }, { status: 201 });
}
