// Task 648 diag — load fli.cjs the way the server does (createRequire from ESM)
// and call its internal request shape directly.
import { createRequire } from 'module';
import { pathToFileURL } from 'url';

const require_ = createRequire(import.meta.url);
const fliPath = '/home/z/my-project/phoenix-analysis/src/nuvio/fli.cjs';
const fli = require_(fliPath);

// Peek at the module's transport: run a sources call with a bad imdb to see the
// logged status, plus check got-scraping loadability from this exact context.
let gs = null;
try { gs = require_('got-scraping'); } catch (e) { console.log('got-scraping require FAIL:', String(e.message).slice(0, 60)); }
console.log('got-scraping loaded:', gs ? Object.keys(gs).slice(0, 4) : 'NULL');

const streams = await fli.getStreams('tt1375666', 'movie', null, null, {});
console.log('fli.getStreams cards:', streams.length);
console.log('log tail:', (fli.getLog() || []).slice(-3));
