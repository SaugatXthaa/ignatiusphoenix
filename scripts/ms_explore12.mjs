import fs from 'fs';
import { execSync } from 'child_process';
const b22 = fs.existsSync('/tmp/ms_embed_22356.html') ? fs.readFileSync('/tmp/ms_embed_22356.html', 'utf8') : '';
console.log('=== embed 22356 body ===');
const body = b22.slice(b22.indexOf('<body'));
console.log(body.slice(0, 3000).replace(/\s+/g, ' '));
