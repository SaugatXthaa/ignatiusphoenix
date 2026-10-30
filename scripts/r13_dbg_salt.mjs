import crypto from 'node:crypto';
const stored = Buffer.from('01a235d1dcd89e3b6db6110a001fc5b7a4813a3d9acd2db9119485cac9583820e02d173ddc7197203c44a6b13c4739dd44', 'hex');
const salt = stored.subarray(1, 17);
const digest = stored.subarray(17, 49);
const test = (pw) => {
  const got = crypto.createHash('sha256').update(Buffer.concat([salt, Buffer.from(pw, 'utf8')])).digest();
  return got.equals(digest);
};
console.log('stored salt encodes NEW (Pw3ccccccc):', test('Pw3ccccccc'));
console.log('stored salt encodes OLD (Pw2bbbbbbb):', test('Pw2bbbbbbb'));
console.log('stored salt encodes "Pw3ccccccc" trimmed/etc:', test('Pw3ccccccc '.trim()), test(' pw3ccccccc'));
