import { createClient } from '@libsql/client';
const db = createClient({ url: 'libsql://phoenix-ignatiusphoenix.aws-ap-south-1.turso.io', authToken: process.env.TURSO_AUTH_TOKEN });
const tables = ['user_configs', 'trusted_uuids', 'users', 'uploads', 'install_hints', 'version_sids', 'stream_cache'];
for (const t of tables) {
  const r = await db.execute(`SELECT * FROM ${t} LIMIT 5`);
  console.log(`--- ${t}: ${r.rows.length} shown`);
  for (const row of r.rows) {
    const brief = {};
    for (const [k, v] of Object.entries(row)) brief[k] = typeof v === 'string' && v.length > 40 ? v.slice(0, 40) + '…' : (v instanceof Uint8Array ? `<blob ${v.length}B>` : v);
    console.log('   ', JSON.stringify(brief));
  }
}
process.exit(0);
