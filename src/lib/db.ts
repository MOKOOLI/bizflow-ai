import { Pool, type PoolClient } from "@neondatabase/serverless";

const globalForDb = globalThis as typeof globalThis & { bizflowPool?: Pool; bizflowDraftInputPool?: Pool };

function getPool() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured");
  }
  if (!globalForDb.bizflowPool) {
    globalForDb.bizflowPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 5,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000
    });
  }
  return globalForDb.bizflowPool;
}

export async function query<T extends Record<string, unknown> = Record<string, unknown>>(
  strings: TemplateStringsArray,
  ...values: unknown[]
): Promise<T[]> {
  const statement = strings.reduce((sql, part, index) => sql + (index < values.length ? "$" + (index + 1) : "") + part, "");
  const result = await getPool().query<T>(statement, values);
  return result.rows;
}

/**
 * Run tenant-owned database work in one transaction.
 * userId must come from a verified server-side session, never from request JSON.
 * RLS checks both organization and user membership.
 */
export async function withBootstrap<T>(
  userId: string,
  organizationId: string,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await client.query("SELECT set_config('app.bootstrap', 'true', true)");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function withTenant<T>(
  userId: string,
  organizationId: string,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);

    const membership = await client.query(
      "SELECT id, role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
      [organizationId, userId]
    );
    if (membership.rowCount !== 1) {
      throw new Error("Organization access denied");
    }

    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function withWebhook<T>(
  organizationId: string,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
    await client.query("SELECT set_config('app.webhook', 'true', true)");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Internal worker context. Unlike withWebhook, this grants RLS access only
 * to workflows, workflow_executions, and workflow_execution_steps after
 * migrations 0017 and 0018 are applied.
 * Callers must authenticate the worker before entering this transaction.
 */
export async function withWorker<T>(
  organizationId: string,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    const identity = await client.query<{
      session_user: string;
      rolcanlogin: boolean;
      rolsuper: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      rolinherit: boolean;
      rolbypassrls: boolean;
      has_memberships: boolean;
    }>(
      "SELECT session_user, role.rolcanlogin, role.rolsuper, role.rolcreatedb, " +
      "role.rolcreaterole, role.rolinherit, role.rolbypassrls, " +
      "EXISTS (SELECT 1 FROM pg_auth_members membership WHERE membership.member = role.oid) AS has_memberships " +
      "FROM pg_roles role WHERE role.rolname = session_user"
    );
    const role = identity.rows[0];
    if (identity.rowCount !== 1 || role.session_user !== "bizflow_draft_input" ||
        !role.rolcanlogin || role.rolsuper || role.rolcreatedb || role.rolcreaterole ||
        role.rolinherit || role.rolbypassrls || role.has_memberships) {
      throw new Error("Draft-input database connection is not using the isolated least-privilege role");
    }

    await client.query("BEGIN");
    await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
    await client.query("SELECT set_config('app.worker', 'true', true)");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}


/**
 * Run the read-only recovery projection using a separate database login.
 * This credential must be a dedicated bizflow_draft_input role whose
 * database-side organization scope is maintained in worker_private.
 */
function getDraftInputPool() {
  const connectionString = process.env.BIZFLOW_DRAFT_INPUT_DATABASE_URL;
  if (!connectionString) {
    throw new Error("BIZFLOW_DRAFT_INPUT_DATABASE_URL is not configured");
  }
  if (!globalForDb.bizflowDraftInputPool) {
    globalForDb.bizflowDraftInputPool = new Pool({
      connectionString,
      max: 2,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000
    });
  }
  return globalForDb.bizflowDraftInputPool;
}

export function isDraftInputCapabilityConfigured(): boolean {
  return Boolean(process.env.BIZFLOW_DRAFT_INPUT_DATABASE_URL);
}

export async function withDraftInputCapability<T>(
  organizationId: string,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getDraftInputPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
    await client.query("SELECT set_config('app.worker', 'true', true)");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function checkDatabase() {
  const result = await getPool().query("SELECT current_database() AS database, now() AS checked_at");
  return result.rows[0] as { database: string; checked_at: string };
}
