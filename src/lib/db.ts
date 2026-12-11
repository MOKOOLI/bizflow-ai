import { Pool as NeonPool } from "@neondatabase/serverless";
import { Pool as NodePostgresPool } from "pg";

type QueryResult<T extends Record<string, unknown> = Record<string, unknown>> = {
  rows: T[];
  rowCount: number | null;
};

type PoolClient = {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ): Promise<QueryResult<T>>;
  release(): void;
};

type DbPool = {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ): Promise<QueryResult<T>>;
  connect(): Promise<PoolClient>;
};

const globalForDb = globalThis as typeof globalThis & {
  bizflowPool?: DbPool;
  bizflowDraftInputPool?: DbPool;
};

function createPool(connectionString: string, max: number): DbPool {
  const options = {
    connectionString,
    max,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000
  };
  // Production keeps the Neon serverless driver by default. The standard
  // node-postgres driver is opt-in for local PostgreSQL integration tests.
  if (process.env.DATABASE_DRIVER === "pg") {
    return new NodePostgresPool(options) as unknown as DbPool;
  }
  return new NeonPool(options) as unknown as DbPool;
}

function getPool() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured");
  }
  if (!globalForDb.bizflowPool) {
    globalForDb.bizflowPool = createPool(process.env.DATABASE_URL, 5);
  }
  return globalForDb.bizflowPool;
}

export async function query<T extends Record<string, unknown> = Record<string, unknown>>(
  strings: TemplateStringsArray,
  ...values: unknown[]
): Promise<T[]> {
  const statement = strings.reduce(
    (sql, part, index) => sql + part + (index < values.length ? "$" + (index + 1) : ""),
    ""
  );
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
 * Dedicated connection for the read-only recovery projection. It must use
 * the isolated bizflow_draft_input database login, never DATABASE_URL.
 */
function getDraftInputPool() {
  const connectionString = process.env.BIZFLOW_DRAFT_INPUT_DATABASE_URL;
  if (!connectionString) {
    throw new Error("BIZFLOW_DRAFT_INPUT_DATABASE_URL is not configured");
  }
  if (!globalForDb.bizflowDraftInputPool) {
    globalForDb.bizflowDraftInputPool = createPool(connectionString, 2);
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
  let transactionStarted = false;
  try {
    const identity = await client.query<{
      session_user: string;
      current_user: string;
      rolcanlogin: boolean;
      rolsuper: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      rolinherit: boolean;
      rolbypassrls: boolean;
      has_role_memberships: boolean;
    }>(
      "SELECT session_user, current_user, r.rolcanlogin, r.rolsuper, r.rolcreatedb, " +
      "r.rolcreaterole, r.rolinherit, r.rolbypassrls, " +
      "EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid) AS has_role_memberships " +
      "FROM pg_roles r WHERE r.rolname = session_user"
    );
    const role = identity.rows[0];
    if (identity.rowCount !== 1 || role.session_user !== "bizflow_draft_input" ||
        role.current_user !== role.session_user ||
        !role.rolcanlogin || role.rolsuper || role.rolcreatedb || role.rolcreaterole ||
        role.rolinherit || role.rolbypassrls || role.has_role_memberships) {
      throw new Error("Draft-input database connection is not using the isolated least-privilege role");
    }

    await client.query("BEGIN");
    transactionStarted = true;
    await client.query("SELECT set_config('app.organization_id', $1, true)", [organizationId]);
    await client.query("SELECT set_config('app.worker', 'true', true)");
    const result = await work(client);
    await client.query("COMMIT");
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Preserve the original capability or query failure.
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function checkDatabase() {
  const result = await getPool().query("SELECT current_database() AS database, now() AS checked_at");
  return result.rows[0] as { database: string; checked_at: string };
}
