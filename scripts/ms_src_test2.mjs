import { MultiShows, msFetch, ensureSiteAccess } from '../src/source/MultiShows.js';
const src = new MultiShows({ log: () => {} });
const ctx = { config: {}, hostUrl: 'http://127.0.0.1:7000', log: () => {} };
// monkey-patch the class internals via prototype — access private helpers through the instance
await ensureSiteAccess();
console.log('[1] site access ok');
// search via the module-internal function: replicate by calling handleInternal with a fake fetcher
// instead: directly exercise searchItem exported? not exported. Use the debug env: add logging.
// Simplest: call the resolve pieces through the real handleInternal but first check search via fetch
const home = await msFetch('/');
console.log('[2] home:', home.status, home.body.length, 'has search snapshot:', home.body.includes('search-component'));
// Now run handleInternal and time each stage via console timing in the source (no logging) —
// instead intercept: run the pieces manually
const tmdb = { title: 'Inception', year: 2010 };
// search path = same code as source; emulate by hitting the module internals via a second import of the file with query param
