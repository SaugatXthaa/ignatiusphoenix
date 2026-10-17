// Direct Animo source debug — run the class standalone with captured logs.
const log = (...a) => console.log('[animo]', ...a);
const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
for (const k of Object.keys(orig)) console[k] = (...a) => { orig[k]('[c]', ...a); };

const { Animo } = await import('/home/z/my-project/phoenix-analysis/src/source/Animo.js');
const { Fetcher } = await import('/home/z/my-project/phoenix-analysis/src/utils/Fetcher.js');
const { ImdbId } = await import('/home/z/my-project/phoenix-analysis/src/utils/id.js');
console.log = orig.log; console.warn = orig.warn; console.error = orig.error; console.info = orig.info; console.debug = orig.debug;

const fetcher = new Fetcher();
const __json = fetcher.json.bind(fetcher);
fetcher.json = async (ctx, url, opts) => { console.log('[fetch]', String(url).slice(0, 110)); try { return await __json(ctx, url, opts); } catch (e) { console.log('[fetch FAIL]', String(url).slice(0, 110), '->', e.constructor.name); throw e; } };

const source = new Animo(fetcher);
const ctx = { hostUrl: 'http://127.0.0.1:7169', log: (...a) => console.log('[ctx]', ...a) };

const t0 = Date.now();
let cards = [];
try {
  cards = await source.handleInternal(ctx, 'series', ImdbId.fromString('tt22248376:1:1'));
} catch (e) {
  console.log('SERIES round THREW:', e.constructor.name, e.message);
}
console.log(`\nSERIES Frieren S1E1: ${cards.length} cards @${((Date.now() - t0) / 1000).toFixed(1)}s`);
for (const c of cards) {
  console.log(` - ${c.meta.title} | ${(c.url.href || '').slice(0, 70)} | subs=${(c.meta.subtitles || []).length}`);
}

const t1 = Date.now();
let movieCards = [];
try { movieCards = await source.handleInternal(ctx, 'movie', ImdbId.fromString('tt5311514')); } catch (e) { console.log('MOVIE round THREW:', e.constructor.name, e.message); }
console.log(`\nMOVIE Your Name: ${movieCards.length} cards @${((Date.now() - t1) / 1000).toFixed(1)}s`);
for (const c of movieCards) console.log(` - ${c.meta.title}`);

const t2 = Date.now();
let s2Cards = [];
try { s2Cards = await source.handleInternal(ctx, 'series', ImdbId.fromString('tt22248376:2:1')); } catch (e) { console.log('S2 round THREW:', e.constructor.name, e.message); }
console.log(`\nSERIES Frieren S2E1: ${s2Cards.length} cards @${((Date.now() - t2) / 1000).toFixed(1)}s`);
for (const c of s2Cards) console.log(` - ${c.meta.title}`);

process.exit(0);
