process.env.DATABASE_URL = 'file:///tmp/r13_dbg.db';
process.env.SECRET_KEY = 'dbg-secret';
const store = await import('/home/z/my-project/phoenix-fix/src/utils/userStore.cjs');
const { createClient } = await import('@libsql/client');
const db = createClient({ url: 'file:///tmp/r13_dbg.db' });
const uuid2 = 'a2b3c4d5-1111-4222-8333-abcdefabcdef';
const r = await db.execute({ sql: 'SELECT password_hash FROM user_configs WHERE user_uuid = ?', args: [uuid2] });
const stored = Buffer.from(r.rows[0].password_hash); // may come back as ArrayBuffer/string
console.log('stored type:', r.rows[0].password_hash?.constructor?.name, 'len:', stored.length);
console.log('stored hex:', Buffer.from(stored).toString('hex'));
const h1 = store.hashPassword('Pw3ccccccc');
const h2 = store.hashPassword('Pw2bbbbbbb');
console.log('expected NEW hex:', h1.toString('hex'));
console.log('expected OLD hex:', h2.toString('hex'));
console.log('match NEW:', Buffer.compare(Buffer.from(stored), h1) === 0);
console.log('match OLD:', Buffer.compare(Buffer.from(stored), h2) === 0);
// what does verifyPasswordHash see?
const verifySrc = (await import('node:fs')).readFileSync('/home/z/my-project/phoenix-fix/src/utils/userStore.cjs','utf8');
console.log('verify NEW via store.verifyPassword? (not exported) — checking row read via getQuery path:');
const row = await store.getSecurityEmail; // placeholder
process.exit(0);
