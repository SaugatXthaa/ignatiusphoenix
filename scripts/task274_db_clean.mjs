// Task 274 — remove the Task-150-era orphan tables from Turso so the app's
// own DDL (Task 202 v2 schema) recreates them with the correct shapes.
// The `users` table name COLLIDES (orphan: uuid/pwhash/created_at vs the
// app's uuid/password_hash/config/salt/created_at) — must go.
import { createClient } from '@libsql/client';
const db = createClient({
  url: process.env.TURSO_DATABASE_URL || 'libsql://phoenix-ignatiusphoenix.aws-ap-south-1.turso.io',
  authToken: process.env.TURSO_AUTH_TOKEN || 'eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJhIjoicnciLCJpYXQiOjE3OTE5ODc2NDgsImlkIjoiMDFhMTM5N2ItY2UwMS03M2U3LWFlOWItMWM2Nzc2OGVkM2ZiIiwia2lkIjoiaGRWOTY5enlma3g3U0Znb3lQX0FPOG50aWhFMnozakZNQVNuY0RONTIzayIsInJpZCI6ImZjNGMxZDFiLTFlY2QtNGE1Ny1hZjY3LTM4NmI0MDUzODBlNCJ9.DwSWmddDRBYm4gAGJ4gGTwD-xhah5uXZ2kcTsjQCdnodqdmjPWe0wNzCGTJjDSFbRpm7HBxns1RBHRYte1QJCg',
});
for (const t of ['config_sync', 'users', 'meta']) {
  await db.execute(`DROP TABLE IF EXISTS ${t}`);
  console.log('dropped orphan:', t);
}
const s = await db.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
console.log('tables now:', s.rows.map((r) => r.name).join(', ') || '(empty — app DDL will create)');
process.exit(0);
