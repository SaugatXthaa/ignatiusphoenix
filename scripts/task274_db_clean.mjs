// Task 274 — remove the Task-150-era orphan tables from Turso so the app's
// own DDL (Task 202 v2 schema) recreates them with the correct shapes.
// The `users` table name COLLIDES (orphan: uuid/pwhash/created_at vs the
// app's uuid/password_hash/config/salt/created_at) — must go.
import { createClient } from '@libsql/client';
const db = createClient({
  url: process.env.TURSO_DATABASE_URL || 'libsql://phoenix-ignatiusphoenix.aws-ap-south-1.turso.io',
  authToken: process.env.TURSO_AUTH_TOKEN || '',
});
for (const t of ['config_sync', 'users', 'meta']) {
  await db.execute(`DROP TABLE IF EXISTS ${t}`);
  console.log('dropped orphan:', t);
}
const s = await db.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
console.log('tables now:', s.rows.map((r) => r.name).join(', ') || '(empty — app DDL will create)');
process.exit(0);
