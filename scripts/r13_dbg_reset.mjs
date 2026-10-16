process.env.DATABASE_URL = 'file:///tmp/r13_dbg.db';
process.env.SECRET_KEY = 'dbg-secret';
const store = await import('/home/z/my-project/phoenix-fix/src/utils/userStore.cjs');
const uuid = await store.createUserAccount('Pw1aaaaaaa', { note: 'dbg' }, 'dbg@Example.COM');
console.log('created (api/user shape):', uuid.uuid);
// now create a v2-only account via saveUserConfig (the /api/config/save shape)
const uuid2 = 'a2b3c4d5-1111-4222-8333-abcdefabcdef';
const hash = store.hashPassword('Pw2bbbbbbb');
await store.saveUserConfig(uuid2, hash, { note: 'v2-only', lastModified: 1, configVersion: 2 }, 'v2only@Example.COM');
console.log('v2-only account saved:', uuid2);
const email = await store.getSecurityEmail(uuid2);
console.log('stored email:', email);
const before = await store.verifyUserGetConfigAndHash(uuid2, 'Pw2bbbbbbb');
console.log('verify BEFORE reset:', before ? 'OK' : 'FAIL');
const out = await store.resetAccountPassword(uuid2, 'Pw3ccccccc');
console.log('reset out:', out ? `ok (configVersion=${out.config?.configVersion})` : 'NULL');
const after = await store.verifyUserGetConfigAndHash(uuid2, 'Pw3ccccccc');
console.log('verify NEW password after reset:', after ? 'OK' : 'FAIL');
const old = await store.verifyUserGetConfigAndHash(uuid2, 'Pw2bbbbbbb');
console.log('verify OLD password after reset (must FAIL):', old ? 'STILL WORKS (BAD)' : 'dead (good)');
// raw row dump
const { createClient } = await import('@libsql/client');
const db = createClient({ url: 'file:///tmp/r13_dbg.db' });
const r = await db.execute("SELECT user_uuid, length(password_hash) AS len, hex(substr(password_hash,1,1)) AS ver, updated_at FROM user_configs WHERE user_uuid = '" + uuid2 + "'");
console.log('raw row:', JSON.stringify(r.rows[0]));
const r2 = await db.execute("SELECT hex(substr(password_hash,1,1)) AS ver, length(password_hash) AS len FROM user_configs WHERE user_uuid = '" + uuid.uuid + "'");
console.log('compact-account v2 row:', JSON.stringify(r2.rows[0]));
process.exit(0);
