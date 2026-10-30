// Task 317 unit battery: Latin-vs-Latin discriminator, decode repair,
// HTML sniff (verify + materialize), and route-config fallback helpers.
import { strict as assert } from 'node:assert';

const BASE = process.env.BASE || 'http://localhost:7000';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
};

// ── 1. decodeSubtitleText ──
const st = await import('/home/z/my-project/phoenix-analysis/src/utils/subtitleText.js');
{
  const damaged = Buffer.from('they\uFFFDd send me home. Caf\u00e9 ' + 'word '.repeat(200) + 'x\uFFFDy', 'utf8');
  const out = st.decodeSubtitleText(damaged);
  ok('decode: utf8-with-damage stays utf8 (é intact)', out.includes('Café'), out.slice(0, 40));
  ok('decode: apostrophe repaired', out.includes("they'd"), out.slice(0, 40));
  const latin = Buffer.from('SUE\u00d1O se\u00f1or ni\u00f1o ' + 'que '.repeat(200), 'latin1');
  ok('decode: genuine latin1 decodes as latin1', st.decodeSubtitleText(latin).includes('SUEÑO señor'));
  const clean = Buffer.from('Olá você estão ' + 'que '.repeat(200), 'utf8');
  ok('decode: clean utf8 untouched', st.decodeSubtitleText(clean).includes('Olá você'));
  const u16 = Buffer.from('\ufeffOlá mundo ' + 'que '.repeat(200), 'utf16le');
  ok('decode: utf16 BOM decoded', st.decodeSubtitleText(u16).includes('Olá mundo'));
}

// ── 2. Latin discriminator ──
const sp = await import('/home/z/my-project/phoenix-analysis/src/utils/subtitleProviders.js');
const { detectLatinLanguage, latinVerdictFor, verdictForCandidate } = sp.__latinForTest;
{
  const pt = 'Você está bem? Não sei o que você quer dizer com isso. A gente precisa falar sobre aquilo que aconteceu ontem à noite. Meu Deus, não posso acreditar nisso. Ela disse que não vai voltar nunca mais para esta casa, e eu acho que ela tem razão. Tudo bem, vamos embora daqui agora mesmo. '.repeat(6);
  const es = 'No sé qué quieres decir con eso. Tenemos que hablar sobre lo que pasó anoche. Dios mío, no puedo creer esto. Ella dijo que no va a volver nunca más a esta casa, y creo que tiene razón. Está bien, vámonos de aquí ahora mismo. Gracias, hasta luego. '.repeat(6);
  const en = "You don't know what you're talking about. We need to talk about what happened last night. Oh my God, I can't believe this. She said she's never coming back to this house, and I think she's right. It's okay, let's get out of here right now. Are you coming with me or staying here? Thanks, see you later.".repeat(6);
  const fr = "Je ne sais pas ce que tu veux dire. Nous devons parler de ce qui s'est passé hier soir. Mon Dieu, je ne peux pas le croire. Elle a dit qu'elle ne reviendra jamais dans cette maison, et je pense qu'elle a raison. C'est bon, partons d'ici maintenant. Tu viens avec moi ou tu restes ici? Merci, à plus tard.".repeat(6);
  const de = 'Ich weiß nicht, was du meinst. Wir müssen darüber sprechen, was letzte Nacht passiert ist. Mein Gott, ich kann das nicht glauben. Sie sagte, sie kommt nie wieder in dieses Haus zurück, und ich denke, sie hat recht. Es ist gut, lass uns jetzt hier raus. Kommst du mit oder bleibst du hier? Danke, bis später. '.repeat(6);
  const it = 'Non so cosa vuoi dire. Dobbiamo parlare di quello che è successo ieri sera. Oh Dio, non ci posso credere. Ha detto che non tornerà mai più in questa casa, e penso che abbia ragione. Va bene, andiamocene da qui adesso. Vieni con me o resti qui? Grazie, a dopo. '.repeat(6);
  const tr = 'Ne dediğini bilmiyorsun. Dün gece olanlar hakkında konuşmamız gerek. Tanrım, buna inanamıyorum. Bu eve bir daha asla gelmeyeceğini söyledi, ve bence haklı. Tamam, tamam, hemen buradan gidelim. Benimle geliyor musun yoksa burada mı kalıyorsun? Teşekkürler, sonra görüşürüz. '.repeat(6);
  ok('detect: pt', detectLatinLanguage(pt)?.best === 'pt');
  ok('detect: es', detectLatinLanguage(es)?.best === 'es');
  ok('detect: en', detectLatinLanguage(en)?.best === 'en');
  ok('detect: fr', detectLatinLanguage(fr)?.best === 'fr');
  ok('detect: de', detectLatinLanguage(de)?.best === 'de');
  ok('detect: it', detectLatinLanguage(it)?.best === 'it');
  ok('detect: tr', detectLatinLanguage(tr)?.best === 'tr');
  ok('detect: tiny sample → null', detectLatinLanguage('hello there friend') === null);
  // Verdict flips + family guards
  const vEnPt = verdictForCandidate('en', pt);
  ok('verdict: claimed en + PT → relabel pt family', vEnPt?.relabel === 'pt' || vEnPt?.relabel === 'pt-br', JSON.stringify(vEnPt));
  ok('verdict: claimed es + PT → relabel', ['pt', 'pt-br'].includes(latinVerdictFor('es', pt)?.relabel));
  ok('verdict: claimed pt + ES → relabel es', latinVerdictFor('pt', es)?.relabel === 'es');
  ok('verdict: claimed es-419 + ES → same family, no flip', latinVerdictFor('es-419', es) === null);
  ok('verdict: claimed pt-br + PT → same family, no flip', latinVerdictFor('pt-br', pt) === null);
  ok('verdict: claimed en + EN → no flip', latinVerdictFor('en', en) === null);
  const brokenEn = 'this was very good but he say to me the thing about the house and I say no way this is not the truth of what happen in that night when they come to the place and take everything. '.repeat(6);
  ok('verdict: broken-EN stays en', latinVerdictFor('en', brokenEn) === null);
  ok('verdict: unknown claim + PT → relabel', ['pt', 'pt-br'].includes(latinVerdictFor('xx', pt)?.relabel));
  // Full verify pass end-to-end: a Portuguese file claimed en inside a candidate list
  const srt = '1\n00:00:01,000 --> 00:00:03,000\n' + pt.slice(0, 900) + '\n\n2\n00:00:04,000 --> 00:00:06,000\n' + pt.slice(900, 1800) + '\n';
  const mockFetcher = { fetchWithTimeout: async () => ({ status: 200, data: Buffer.from(srt, 'utf8') }) };
  const cands = [{ provider: 'granite', langCode: 'en', langName: 'English', ref: { p: 'granite', u: 'https://cache.vdrk.site/v1/vtt/movie/278/English.vtt', l: 'en' } }];
  const vr = await sp.__verifyDetailedForTest(mockFetcher, {}, cands, new Set(['en']), () => {}, { budgetMs: 4000 });
  ok('verify pass: PT-file claimed en → relabeled in verified[]', vr.verified[0]?.langCode === 'pt' || vr.verified[0]?.langCode === 'pt-br', JSON.stringify(vr.verified[0]?.langCode));
  // HTML sniff: 502 @font-face page → dropped
  const htmlPage = Buffer.from('<!DOCTYPE html><html><head><style>@font-face{font-family:"Roobert";}</style></head><body>502</body></html>' + 'x'.repeat(600), 'utf8');
  const mock2 = { fetchWithTimeout: async () => ({ status: 200, data: htmlPage }) };
  const vr2 = await sp.__verifyDetailedForTest(mock2, {}, cands, new Set(['en']), () => {}, { budgetMs: 4000 });
  ok('verify pass: HTML error page dropped', vr2.verified.length === 0, JSON.stringify(vr2.verified.length));
  // bytesToVtt HTML guard (via materializeTrack on a real server boot — here
  // unit-level through the export if present; else route battery covers it)
}

// ── 3. Route-level: live battery against the booted server ──
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  // health
  const h = await fetch(`${BASE}/health`).then((r) => r.json()).catch(() => null);
  ok('server up (health)', !!h, JSON.stringify(h));
  // plain /subtitles with NO config → must NOT be en-only when an owner
  // config with subtitle prefs exists in the store (owner-default fallback).
  // On a fresh sandbox boot there is no owner entry → falls back to en-only
  // honestly. Assert the header EXPLAINS the source either way.
  const r1 = await fetch(`${BASE}/subtitles/movie/tt0111161.json`);
  const dbg1 = r1.headers.get('x-phoenix-subs-debug') || '';
  ok('plain /subtitles: cfgSrc marker present', /cfgSrc=/.test(dbg1), dbg1);
  ok('plain /subtitles: no crash + shape', Array.isArray((await r1.json()).subtitles));
  // explicit query still works
  const r2 = await fetch(`${BASE}/subtitles/movie/tt0111161.json?sub_langs_primary=en&sub_langs_secondary=ko&sub_dual=on`);
  const dbg2 = r2.headers.get('x-phoenix-subs-debug') || '';
  ok('explicit query: secondary=1 dual=1', /secondary=1/.test(dbg2) && /dual=1/.test(dbg2), dbg2);
} catch (e) {
  ok('route battery ran (server may be down in pure-unit mode)', false, e.message);
}

console.log(`\ntask317_sublatin_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
