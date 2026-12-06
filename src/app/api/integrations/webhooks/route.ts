import { createHash, randomBytes, randomUUID } from "node:crypto";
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
  let allowedOrigins: string[] = [];
  try {
    const body = JSON.parse(raw) as { name?: unknown; allowedOrigins?: unknown };
    name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
    allowedOrigins = Array.isArray(body.allowedOrigins) ? body.allowedOrigins.filter((x): x is string => typeof x === "string").slice(0, 10).map(value => {
      const url = new URL(value);
      if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) throw new Error("Origins must use HTTPS (except localhost).");
      if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) throw new Error("Enter an origin only, without a path.");
      return url.origin;
    }) : [];
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid JSON body" }, { status: 400 });
  }
  if (allowedOrigins.length === 0) {
    return NextResponse.json({ error: "Enter at least one allowed storefront origin (for example https://shop.example)." }, { status: 400 });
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
  const trackingToken = randomBytes(32).toString("base64url");
  const trackingTokenHash = createHash("sha256").update(trackingToken).digest("hex");

  await withTenant(account.id, account.primary_organization_id, async (client) => {
    await client.query(
      `INSERT INTO store_connections
        (id, organization_id, provider, display_name, status, credential_ciphertext, credential_key_version, scopes, tracking_token_hash, allowed_origins)
       VALUES ($1, $2, 'custom_webhook', $3, 'pending', $4, 'v1', ARRAY['orders','customers'], $5, $6)`,
      [connectionId, account.primary_organization_id, name, encryptedSecret, trackingTokenHash, allowedOrigins]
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
    trackingToken,
    trackingTokenShownOnce: true,
    allowedOrigins,
    supportedSignatures: ["WooCommerce X-WC-Webhook-Signature", "x-bizflow-signature"]
  }, { status: 201 });
}
