import { DatabaseSync } from "node:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Pool, PoolClient, types as pgTypes } from "pg";
import { Pool as NeonPool, types as neonTypes } from "@neondatabase/serverless";
import type { Row } from "./types";
import { migrate } from "./migrations";
pgTypes.setTypeParser(20, (value) => Number(value));
neonTypes.setTypeParser(20, (value) => Number(value));
export interface DB {
  all(sql: string, params?: any[]): Promise<Row[]>;
  get(sql: string, params?: any[]): Promise<Row | undefined>;
  run(sql: string, params?: any[]): Promise<void>;
  tx<T>(work: (db: DB) => Promise<T>): Promise<T>;
}
const transactionScope = new AsyncLocalStorage<DB>();
export const transactionActive = () => !!transactionScope.getStore();
function postgresSql(sql: string) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}
function pgAdapter(pool: Pool | PoolClient): DB {
  return {
    async all(sql, p = []) {
      return (await pool.query(postgresSql(sql), p)).rows;
    },
    async get(sql, p = []) {
      return (await pool.query(postgresSql(sql), p)).rows[0];
    },
    async run(sql, p = []) {
      await pool.query(postgresSql(sql), p);
    },
    async tx(work) {
      const active = transactionScope.getStore();
      if (active) return work(active);
      const client =
        "connect" in pool
          ? await (pool as Pool).connect()
          : (pool as PoolClient);
      try {
        await client.query("BEGIN");
        const scoped = pgAdapter(client);
        const result = await transactionScope.run(scoped, () => work(scoped));
        await client.query("COMMIT");
        return result;
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        if ("connect" in pool) client.release();
      }
    },
  };
}
function sqliteAdapter(file: DatabaseSync): DB {
  let queue = Promise.resolve();
  async function serial<T>(work: () => Promise<T>): Promise<T> {
    if (transactionScope.getStore() === adapter) return work();
    const previous = queue;
    let release!: () => void;
    queue = new Promise<void>((r) => (release = r));
    await previous;
    try {
      return await work();
    } finally {
      release();
    }
  }
  const adapter: DB = {
    async all(sql, p = []) {
      return serial(async () => file.prepare(sql).all(...p) as Row[]);
    },
    async get(sql, p = []) {
      return serial(async () => file.prepare(sql).get(...p) as Row | undefined);
    },
    async run(sql, p = []) {
      return serial(async () => {
        file.prepare(sql).run(...p);
      });
    },
    async tx(work) {
      if (transactionScope.getStore() === adapter) return work(adapter);
      return serial(async () => {
        file.exec("BEGIN IMMEDIATE");
        try {
          const result = await transactionScope.run(adapter, () =>
            work(adapter),
          );
          file.exec("COMMIT");
          return result;
        } catch (e) {
          file.exec("ROLLBACK");
          throw e;
        }
      });
    },
  };
  return adapter;
}
const globalDb = globalThis as unknown as {
  skillmapDb?: Promise<DB>;
  skillmapMigration3?: Promise<void>;
};
export async function database(): Promise<DB> {
  const active = transactionScope.getStore();
  if (active) return active;
  if (
    process.env.VERCEL === "1" &&
    !process.env.DATABASE_URL?.startsWith("postgres")
  )
    throw Error("Vercel requires an external PostgreSQL DATABASE_URL.");
  const automaticMigrations =
    process.env.RUN_MIGRATIONS === "true" ||
    (process.env.RUN_MIGRATIONS !== "false" && process.env.VERCEL !== "1");
  if (!globalDb.skillmapDb)
    globalDb.skillmapDb = (async () => {
      let db: DB;
      const schema = readFileSync(
        path.join(process.cwd(), "db/schema.sql"),
        "utf8",
      );
      if (process.env.DATABASE_URL?.startsWith("postgres")) {
        const Driver = new URL(process.env.DATABASE_URL).hostname.endsWith(
          ".neon.tech",
        )
          ? NeonPool
          : Pool;
        const pool = new Driver({
          connectionString:
            automaticMigrations && process.env.DATABASE_URL_UNPOOLED
              ? process.env.DATABASE_URL_UNPOOLED
              : process.env.DATABASE_URL,
          max: 3,
          connectionTimeoutMillis: 10000,
          idleTimeoutMillis: 20000,
          query_timeout: 30000,
          statement_timeout: 25000,
        }) as unknown as Pool;
        pool.on("connect", (client) =>
          client.on("error", () => {
            console.warn("PostgreSQL connection interrupted");
          }),
        );
        pool.on("error", () => {
          console.warn("PostgreSQL idle connection interrupted");
        });
        db = pgAdapter(pool);
        if (automaticMigrations)
          await db.tx(async (tx) => {
            await tx.run("SET LOCAL client_min_messages=warning");
            await tx.get("SELECT pg_advisory_xact_lock(735100)");
            for (const statement of schema.split(";").filter((s) => s.trim()))
              await tx.run(statement);
          });
      } else {
        const filePath =
          process.env.SQLITE_PATH ||
          path.join(process.cwd(), "data/skillmap.db");
        mkdirSync(path.dirname(filePath), { recursive: true });
        const file = new DatabaseSync(filePath);
        file.exec(
          "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;",
        );
        file.exec(schema);
        db = sqliteAdapter(file);
      }
      return db;
    })();
  const db = await globalDb.skillmapDb;
  if (!globalDb.skillmapMigration3)
    globalDb.skillmapMigration3 = db.tx((tx) =>
      (async () => {
        if (process.env.DATABASE_URL?.startsWith("postgres"))
          await tx.get("SELECT pg_advisory_xact_lock(735100)");
        if (automaticMigrations) {
          if (process.env.DATABASE_URL?.startsWith("postgres"))
            await tx.run("SET LOCAL client_min_messages=warning");
          await migrate(tx, !!process.env.DATABASE_URL?.startsWith("postgres"));
        } else if (
          !(await tx.get(
            "SELECT version FROM schema_migrations WHERE version=11",
          ))
        )
          throw Error("Apply the database migrations before serving requests.");
      })(),
    );
  await globalDb.skillmapMigration3;
  return db;
}
export const json = (s: string | null | undefined, fallback: any = {}) => {
  try {
    return s ? JSON.parse(s) : fallback;
  } catch {
    return fallback;
  }
};
