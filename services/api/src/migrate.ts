import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL não definida");

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
const files = (await readdir(migrationsDir))
  .filter((f) => f.endsWith(".sql"))
  .sort();

const pool = new pg.Pool({ connectionString: databaseUrl });
await pool.query(
  `CREATE TABLE IF NOT EXISTS schema_migrations (
     filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
);
const applied = new Set(
  (await pool.query("SELECT filename FROM schema_migrations")).rows.map(
    (r: { filename: string }) => r.filename,
  ),
);

for (const file of files) {
  if (applied.has(file)) {
    console.log(`= ${file} (já aplicada)`);
    continue;
  }
  const sql = await readFile(join(migrationsDir, file), "utf8");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(sql);
    await client.query(
      "INSERT INTO schema_migrations (filename) VALUES ($1)", [file],
    );
    await client.query("COMMIT");
    console.log(`+ ${file}`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
await pool.end();
console.log("Migrations em dia.");
