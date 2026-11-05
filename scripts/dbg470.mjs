// Focused debug of the 470 unit failures — print the actual job verdicts.
import { rememberTrConfig, getTrConfigFor, effectiveProviderChain, materializeTranslatedTrack, trJobState } from '../src/utils/subtitleTranslation.js';

const ctx = {};
const SRC_VTT = 'WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.000\nHello world.\n';
const helpers = {
  ctx,
  materializeRef: async () => SRC_VTT,
  storeLookup: null,
  sidForToken: (t) => (t === 'tok-470' ? 'sid-470' : ''),
  langOk: (c) => ['en', 'ko', 'hi', 'de'].includes(c),
  langName: (c) => ({ en: 'English', ko: 'Korean', hi: 'Hindi', de: 'German' })[c] || c,
  logger: { warn: (m) => console.log('LOG:', m) },
};
function mkFetcher(routes) {
  const calls = [];
  return {
    calls,
    fetchWithTimeout: async (ctx2, url, opts = {}) => {
      calls.push({ url: String(url), data: opts.data });
      for (const r of routes) {
        if (r.match(String(url))) {
          const out = typeof r.reply === 'function' ? await r.reply(opts, url) : r.reply;
          return { status: out.status ?? 200, headers: {}, data: out.body };
        }
      }
      return { status: 404, headers: {}, data: 'no route' };
    },
  };
}

rememberTrConfig('sid-470', { tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: 'gk', tr_multi: 'on', tr_providers: 'openai', tr_openai_api_key: 'ok', sub_langs_primary: 'en', sub_langs_secondary: 'de' });
console.log('chain:', effectiveProviderChain(getTrConfigFor('sid-470')).map((p) => p.id));

const fFail = mkFetcher([
  { match: (u) => u.includes('api.openai.com'), reply: { status: 500, body: 'boom' } },
  { match: (u) => u.includes('generativelanguage'), reply: { status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: '<e id="0">Hallo Welt.</e>' } ] } }] }) } },
]);
const refFail = { p: 'xlat', src: { p: 'granite', u: 'https://cache.vdrk.site/dbg-fail.vtt', l: 'en' }, to: 'de', w: 'x', k: 'tok-470', pr: 'openai' };
const r1 = await materializeTranslatedTrack(refFail, { ...helpers, fetcher: fFail });
console.log('r1 pending:', r1.pending, 'err:', r1.error);
for (let i = 0; i < 40 && trJobState(refFail) === 'pending'; i++) await new Promise((r) => setTimeout(r, 400));
console.log('final state:', trJobState(refFail));
const r2 = await materializeTranslatedTrack(refFail, { ...helpers, fetcher: fFail });
console.log('r2 pending:', r2.pending, 'error:', JSON.stringify(r2.error));
console.log('calls:', fFail.calls.map((c) => c.url.slice(0, 60)));
