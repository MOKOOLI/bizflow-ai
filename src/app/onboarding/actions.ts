"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/server";
import { query, withBootstrap } from "@/lib/db";

export async function createWorkspace(formData: FormData) {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id || !session.user.email) {
    redirect("/auth/sign-in");
  }

  const name = String(formData.get("workspaceName") ?? "").trim().slice(0, 80);
  if (name.length < 2) {
    throw new Error("Workspace name must contain at least 2 characters.");
  }

  const [user] = await query<{ id: string; primary_organization_id: string | null }>`
    INSERT INTO app_users (auth_subject, email, display_name)
    VALUES (${session.user.id}, ${session.user.email}, ${session.user.name ?? ""})
    ON CONFLICT (auth_subject)
    DO UPDATE SET email = EXCLUDED.email, display_name = EXCLUDED.display_name, updated_at = now()
    RETURNING id, primary_organization_id
  `;

  if (!user) throw new Error("Could not initialize your account.");
  if (user.primary_organization_id) redirect("/");

  const organizationId = randomUUID();
  const suffix = organizationId.slice(0, 6);
  const baseSlug = name.toLowerCase().normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "workspace";
  const slug = `${baseSlug}-${suffix}`;

  await withBootstrap(user.id, organizationId, async (client) => {
    await client.query(
      "INSERT INTO organizations (id, name, slug) VALUES ($1, $2, $3)",
      [organizationId, name, slug]
    );
    await client.query(
      "INSERT INTO organization_memberships (organization_id, user_id, role) VALUES ($1, $2, 'owner')",
      [organizationId, user.id]
    );
  });

  await query`
    UPDATE app_users
    SET primary_organization_id = ${organizationId}, updated_at = now()
    WHERE id = ${user.id}
  `;

  redirect("/");
}
