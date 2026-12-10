# Draft-input database capability: production runbook

## Scope and safety

This runbook provisions the isolated, read-only database login used only by the worker recovery draft-input projection. It does **not** enable customer messaging, outbound provider calls, or automatic approvals.

Do not run this against production until:
- the migration fix in this branch has been reviewed and merged;
- a fresh disposable Neon branch has passed migrations 0015–0023 and the security checks below;
- the production backup/restore point and maintenance window are confirmed;
- the operator has explicitly approved the production change.

Never put database passwords in SQL files, shell history, GitHub, pull-request comments, logs, or chat. Set the LOGIN role password through the Neon Console's supported role/password flow and store the resulting connection string only in the approved secret manager.

## 1. Preflight

1. Confirm the target Neon project, production branch, and database name.
2. Confirm the latest production migration state. Do not rerun migrations already recorded as applied.
3. Create/confirm a recoverable Neon restore point or branch before changes.
4. Connect with the approved database-administration login. Confirm it can create roles and is a member of `bizflow_owner` (directly or through an approved role-membership chain). Because `bizflow_owner` is provisioned as `NOLOGIN`, do not attempt to authenticate directly as that role.

   Verify the exact role-membership path before applying migration 0023:

   ```sql
   SELECT
     session_user,
     current_user,
     pg_has_role(session_user, 'bizflow_owner', 'MEMBER') AS can_alter_owner_defaults,
     pg_has_role(session_user, 'bizflow_draft_input_owner', 'SET') AS can_set_function_owner;
   ```

   Both privilege checks must be true. The first authorizes the migration's `ALTER DEFAULT PRIVILEGES FOR ROLE bizflow_owner`; the second authorizes its controlled `SET ROLE bizflow_draft_input_owner`. If either is false, stop and have the database administrator correct the membership chain before running migrations.
5. Confirm no existing roles with either reserved name exist, or stop and investigate rather than modifying them blindly.
6. Review the exact migration files 0015–0023 from the approved release commit.

## 2. Provision the two roles

Run as the approved database operator, before migration 0023:

```sql
CREATE ROLE bizflow_draft_input_owner
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;

CREATE ROLE bizflow_draft_input
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;

GRANT bizflow_draft_input_owner TO bizflow_owner;
```

The membership is for the migration operator to execute the migration's controlled `SET ROLE bizflow_draft_input_owner`; it does **not** grant membership to the LOGIN capability role.

Set a strong, unique password for `bizflow_draft_input` using the Neon Console's supported role/password controls. Do not use a shared application password. Do not grant the LOGIN role membership in any other role.

## 3. Apply migrations in order

Apply only migrations not already recorded as applied, in this exact order:

- `0015_customer_contact_suppression.sql`
- `0016_workflow_worker_leases.sql`
- `0017_worker_rls_scope.sql`
- `0018_workflow_execution_steps.sql`
- `0019_workflow_step_fencing.sql`
- `0020_worker_recovery_draft_input.sql`
- `0021_version_bound_recovery_approvals.sql`
- `0022_recovery_approval_step_ledger.sql`
- `0023_isolated_draft_input_capability.sql`

Migration 0023 must come from the reviewed release commit containing the default-privilege revocation. It should be run by the approved migration operator that is a member of `bizflow_draft_input_owner`.

**Default-privilege ownership guard:** `ALTER DEFAULT PRIVILEGES FOR ROLE bizflow_owner` protects only objects created while `current_user` is `bizflow_owner`. Membership in `bizflow_owner` alone does not activate those defaults. Before any future migration creates application tables intended to be owned by `bizflow_owner`, run that DDL in the same database session after `SET ROLE bizflow_owner` and verify `SELECT current_user` returns `bizflow_owner`. If existing production application tables are owned by a different role, stop and review the default-privilege rule for the actual object-creation role; do not assume this migration covers it.

## 4. Add only approved organization scopes

Do not add every organization by default. Obtain the exact organization UUIDs approved for this worker deployment.

For each approved organization, add one allowlist row as the NOLOGIN owner:

```sql
SET ROLE bizflow_draft_input_owner;

INSERT INTO worker_private.draft_input_role_scopes (login_role, organization_id)
VALUES ('bizflow_draft_input', '<approved-organization-uuid>')
ON CONFLICT DO NOTHING;

RESET ROLE;
```

Verify the list with the owner role. The LOGIN capability must not be able to read or modify this table or use the private schema directly.

## 5. Required database verification

Run the following checks using a fresh connection authenticated as `bizflow_draft_input` (not by `SET ROLE` from the application or migration connection):

```sql
SELECT
  session_user,
  current_user,
  rolcanlogin,
  rolsuper,
  rolcreatedb,
  rolcreaterole,
  rolinherit,
  rolbypassrls
FROM pg_roles
WHERE rolname = session_user;
```

Expected identity: both `session_user` and `current_user` are `bizflow_draft_input`; `rolcanlogin` is true; all privilege flags are false.

Also verify:
- zero rows in `pg_auth_members` where the capability role is the member;
- no direct table grants to `bizflow_draft_input`;
- no USAGE on `worker_private`;
- no direct SELECT on customers, workflow executions, organizations, memberships, or other application tables;
- EXECUTE only on `public.get_worker_recovery_draft_input(uuid,uuid,uuid)` among application-specific functions;
- a probe table created later by `bizflow_owner` is not readable by the capability login;
- scope helper returns true only for the exact approved organization when evaluated through the database's intended security-definer path;
- calling the projection without worker context fails with SQLSTATE 42501;
- invalid organization, execution, lease token, stale lease, and unapproved workflow return no eligible row.
- a second tenant with a fully valid, unexpired execution lease and matching running step still returns no row when its organization is absent from the capability login's database allowlist; this verifies that the restrictive RLS fence cannot be bypassed by legacy permissive worker policies.

Do not grant the capability login access to `worker_private.worker_draft_input_scope_allows` or to the allowlist table to make a test pass. The projection's SECURITY DEFINER owner and RLS policy are responsible for the internal helper call.

## 6. Application configuration (separate approval)

Only after database verification passes:
- set `BIZFLOW_DRAFT_INPUT_DATABASE_URL` in the correct Vercel environment to the dedicated login's connection string;
- set `BIZFLOW_WORKER_SECRET` to a unique secret of at least 32 characters;
- set `BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS` to the exact approved comma-separated UUID list;
- keep `DATABASE_URL` separate and never use it for the draft-input pool;
- never expose any of these values to browser/client bundles or logs.

These settings are not included in this database migration and require a separate explicit production approval.

## 7. Rollback / containment

If any privilege or identity check fails:
1. Stop the rollout; do not configure the Vercel capability URL.
2. Remove the dedicated LOGIN role's organization scope rows using the NOLOGIN owner role.
3. Remove or disable the Vercel draft-input capability secret if it was already configured.
4. Revoke the projection function EXECUTE grant from the LOGIN role.
5. Revoke the migration-operator membership in the NOLOGIN owner role after all required migration/allowlist administration is complete.
6. If migration rollback is required, use a reviewed reverse migration or restore point; do not improvise destructive DROP statements on production.

Customer messaging remains disabled throughout this procedure. A successful database read test is not authorization to send messages.
