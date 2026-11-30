// src/utils/subVerdict.js — Task 644: the subtitle VERDICT GATE as its own
// dep-light module, imported by BOTH the addon main path (subtitleProviders.js)
// and the Task-632 parse worker (subParseWorker.cjs verify protocol).
//
// VERBATIM MOVE from subtitleProviders.js (lines 1188-1642 of 1.9.463, the
// Task-285-r20 script census + Task-317 Latin-vs-Latin census + Task-320
// content fingerprint — zero law edits; the only delta is the stocked-language
// catalog becoming an explicit parameter so the worker can enforce the SAME
// law over the wire, and probeSampleOf() hoisting the exact head+mid sample
// slicing runOne used, now the ONE definition both sides share).
//
// Why the move exists (the Task-643 profile, recorded): this math was the
// named post-642 storm blocker — per candidate, contentFingerprint (3.27s) +
// detectLatinLanguage (2.59s) + detectSubLanguage (0.90s) of MAIN-ISOLATE
// self-time ran inside runOne's microtask chains (processTicks → runMicrotasks
// → runOne@subtitleProviders.js:1693) during the sweep+concurrent-resolve
// window; on the 0.1-CPU Render tier that is a saturated loop and timers
// starve exactly like a sync freeze. Task 635e cut the probe BYTES, Task 632
// moved the DECODE off-loop, Task 644 moves the VERDICT+FINGERPRINT math
// off-loop (the same doctrine one layer up).
//
// Everything here is pure text/bytes work — no I/O, no npm deps (node:crypto
// builtin for the SHA-1; decodeSubtitleText from subtitleText.js, itself
// dep-light and already imported by the worker).
import crypto from 'node:crypto';
import { decodeSubtitleText } from './subtitleText.js';

// ─── Task 285 r20: CONTENT-language verification (script-based) ──────────
// User report (Mutiny): granite/natsuki files whose CLAIMED language was
// 'English' carried Arabic/Korean/Portuguese content ("even it said english
// it was showing korean"). Claimed labels can lie at the source; the TEXT
// inside the file cannot. A script census of the cue text detects the true
// language for uniquely-identified scripts (Hangul→ko, Kana→ja, Greek→el,
// Hebrew→he, Thai→th, Georgian→ka, Armenian→hy, …) and detects a wrong
// script family for the multi-language scripts (Cyrillic, Arabic, Han,
// Devanagari, Latin) — mislabeled candidates are RELABELED when the script
// is unique and DROPPED when the claimed script is definitively wrong but
// the true language is ambiguous. Latin content can never disprove a
// Latin-script claim (en/es/fr/… all look alike), so those survive.
const SCRIPT_RANGES = [
  ['ko', /[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/],
  ['ja', /[\u3040-\u30ff\u31f0-\u31ff]/],                       // Kana wins over Han below
  ['el', /[\u0370-\u03ff\u1f00-\u1fff]/],
  ['he', /[\u0590-\u05ff]/],
  ['hy', /[\u0530-\u058f]/],
  ['ar', /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/],
  ['th', /[\u0e00-\u0e7f]/],
  ['lo', /[\u0e80-\u0eff]/],
  ['my', /[\u1000-\u109f]/],
  ['ka', /[\u10a0-\u10ff\u2d00-\u2d2f]/],
  ['am', /[\u1200-\u137f]/],
  ['km', /[\u1780-\u17ff]/],
  ['si', /[\u0d80-\u0dff]/],
  ['ta', /[\u0b80-\u0bff]/],
  ['te', /[\u0c00-\u0c7f]/],
  ['kn', /[\u0c80-\u0cff]/],
  ['ml', /[\u0d00-\u0d7f]/],
  ['bn', /[\u0980-\u09ff]/],
  ['gu', /[\u0a80-\u0aff]/],
  ['pa', /[\u0a00-\u0a7f]/],
];
const SCRIPT_FAMILY_CODES = Object.freeze({
  cyrillic: ['ru', 'uk', 'bg', 'sr', 'mk', 'be', 'kk', 'mn'],
  arabic: ['ar', 'fa', 'ur', 'ps', 'sd'],
  han: ['zh', 'ja', 'ko'],
  devanagari: ['hi', 'mr', 'ne'],
});
// Claimed-language → scripts that are LEGITIMATE for it (Serbian is Latin OR
// Cyrillic; Korean text often embeds Hanja; Japanese = Kana+Han).
const LANG_SCRIPT_OK = Object.freeze({
  sr: ['latin', 'cyrillic'], 'pt-br': ['latin'], mn: ['latin', 'cyrillic'],
  uz: ['latin', 'cyrillic'], kk: ['latin', 'cyrillic'],
  ja: ['ja', 'han'], ko: ['ko', 'han'], zh: ['han'],
  yi: ['hebrew', 'latin'], en: ['latin'], la: ['latin'], eo: ['latin'],
});
function scriptFamilyOfClaimed(code) {
  const c = String(code || '').toLowerCase();
  if (LANG_SCRIPT_OK[c]) return LANG_SCRIPT_OK[c];
  if (SCRIPT_FAMILY_CODES.arabic.includes(c)) return ['arabic'];
  if (SCRIPT_FAMILY_CODES.cyrillic.includes(c)) return ['cyrillic'];
  if (SCRIPT_FAMILY_CODES.devanagari.includes(c)) return ['devanagari'];
  if (['ru', 'uk', 'bg', 'mk', 'be'].includes(c)) return ['cyrillic'];
  if (['es', 'fr', 'de', 'it', 'pt', 'nl', 'tr', 'id', 'ms', 'vi', 'pl', 'sv', 'no', 'da', 'fi',
    'cs', 'hu', 'ro', 'sq', 'et', 'lv', 'lt', 'is', 'ga', 'cy', 'eu', 'gl', 'ca', 'bs', 'mt',
    'lb', 'fo', 'af', 'sw', 'sl', 'sk', 'tl', 'fil'].includes(c)) return ['latin'];
  if (['ar', 'fa', 'ur', 'ps'].includes(c)) return ['arabic'];
  if (['he', 'yi'].includes(c)) return ['hebrew'];
  if (c === 'el') return ['greek'];
  if (['hi', 'mr', 'ne'].includes(c)) return ['devanagari'];
  if (c === 'th') return ['thai'];
  if (c === 'lo') return ['lao'];
  if (c === 'my') return ['myanmar'];
  if (c === 'ka') return ['georgian'];
  if (c === 'hy') return ['armenian'];
  if (c === 'am') return ['ethiopic'];
  if (c === 'km') return ['khmer'];
  if (c === 'si') return ['sinhala'];
  if (['ta', 'te', 'kn', 'ml'].includes(c)) return [c === 'ta' ? 'tamil' : c === 'te' ? 'telugu' : c === 'kn' ? 'kannada' : 'malayalam'];
  if (c === 'bn') return ['bengali'];
  if (c === 'gu') return ['gujarati'];
  if (c === 'pa') return ['gurmukhi'];
  return null; // unknown claim → never drop on its behalf
}
// Returns { code } for a uniquely-identified script, { family } for a script
// shared by several languages, { latin: true } for pure-Latin content, or
// null when the sample carries no decisive script evidence.
export function detectSubLanguage(text) {
  const s = String(text || '');
  if (!s) return null;
  for (const [code, re] of SCRIPT_RANGES) {
    const m = s.match(new RegExp(re.source, 'g'));
    if (m && m.length >= 12) {
      if (code === 'ja') return { code: 'ja' };                 // Kana always decisive
      if (code === 'ko') {
        // Hangul with Kana present → Japanese romaji mixed? Kana wins (checked first).
        return { code: 'ko' };
      }
      if (code === 'ar') return { family: 'arabic' };
      if (code === 'he') return { code: 'he' };
      return { code };
    }
  }
  const han = s.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g);
  if (han && han.length >= 12) return { family: 'han' };
  const cyr = s.match(/[\u0400-\u04ff]/g);
  if (cyr && cyr.length >= 12) return { family: 'cyrillic' };
  const deva = s.match(/[\u0900-\u097f]/g);
  if (deva && deva.length >= 12) return { family: 'devanagari' };
  const latin = s.match(/[A-Za-zÀ-ÿĀ-žĂ-ș]/g);
  if (latin && latin.length >= 40) return { latin: true };
  return null;
}

// ─── Task 317: Latin-vs-Latin content language discrimination ────────────
// The script census above can never disprove a Latin-script claim — en/es/
// fr/pt/… share the alphabet, so a Portuguese file claimed "English" passed
// verification and rendered foreign cues under an English label (the user's
// img_5241/5242 report: "English (PhoeniX)" tracks playing Portuguese;
// probe t317_detail_probe: granite Shawshank rows labeled English). What
// DOES distinguish Latin-script languages is function words — pronouns,
// articles, auxiliaries, negations — which are topic-independent and fill
// dialogue. Weighted profiles (3 = distinctive, 2 = strong, 1 = shared)
// per language we ship; a language without a profile can never WIN a
// relabel (conservative — unknown content keeps its claimed label).
// Matched as whole lowercase tokens (apostrophes included — contractions
// are themselves strong signals: don't / c'est / j'ai / it's).
const LATIN_PROFILES = Object.freeze({
  en: Object.freeze(Object.fromEntries([
    'the', "don't", "it's", "i'm", "can't", "didn't", "wasn't", "isn't", "doesn't", "aren't",
    "we're", "you're", "they're", "i've", "we've", "let's", "won't", "wouldn't", "couldn't",
    "that's", "what's", "there's", "he's", "she's", "ain't", "y'know", "gonna", "wanna", "gotta",
  ].map((w) => [w, 3]).concat([
    'you', 'what', 'right', 'okay', 'know', 'think', 'yeah', 'would', 'could', 'should', 'their',
    'them', 'they', 'about', 'there', 'here', 'when', 'then', 'than', 'been', 'because', 'which',
    'why', 'how', 'just', 'like', 'get', 'got', 'well', 'want', 'even', 'back', 'thanks', 'sorry',
    'hello', 'please', 'who', 'your', 'from', 'have', 'this', 'with', 'not', 'are',
  ].map((w) => [w, 1])))),
  es: Object.freeze(Object.fromEntries([
    'gracias', 'hola', 'usted', 'ustedes', 'nosotros', 'entonces', 'porque', 'dónde', 'cómo',
    'quién', 'ahora', 'oye', 'mira', 'vale', 'tienes', 'puedo', 'quiero', 'vamos', 'también',
    'señor', 'señora', 'niño', 'niña', 'año', 'mañana', 'días', 'estás', 'eres', 'soy', 'somos',
    'tengo', 'tiene', 'hacer', 'hace', 'dijo', 'dice', 'verdad', 'nada', 'bien', 'aquí', 'ahí',
    'sí', 'muy', 'ya', 'pero', 'por', 'para', 'qué', 'más', 'dios', 'oyega',
  ].map((w) => [w, 3]).concat([
    'que', 'de', 'no', 'la', 'el', 'los', 'las', 'un', 'una', 'es', 'está', 'son', 'fue', 'yo',
    'tu', 'él', 'ella', 'mi', 'su', 'del', 'al', 'se', 'lo', 'le', 'les', 'hay', 'va', 'voy',
    'era', 'ser', 'todo', 'todos', 'cuando', 'donde', 'como', 'este', 'esta', 'esto', 'eso',
    'puedes', 'quieres', 'solo', 'sólo', 'dos', 'desde', 'hasta', 'entre', 'sobre', 'estaba',
  ].map((w) => [w, 1])))),
  pt: Object.freeze(Object.fromEntries([
    'não', 'você', 'vocês', 'estão', 'meu', 'minha', 'isso', 'acho', 'gente', 'tá', 'né', 'tô',
    'obrigado', 'obrigada', 'pessoal', 'pra', 'pro', 'muito', 'muita', 'também', 'dela', 'dele',
    'cadê', 'aí', 'então', 'coisa', 'tudo', 'cara', 'cê', 'brigado', 'valeu', 'oi',
  ].map((w) => [w, 3]).concat([
    'que', 'de', 'não', 'para', 'com', 'uma', 'um', 'está', 'em', 'os', 'as', 'mas', 'se', 'eu',
    'ele', 'ela', 'nós', 'eles', 'meu', 'seu', 'pelo', 'pela', 'por', 'dos', 'das', 'ser', 'tem',
    'foi', 'era', 'estava', 'será', 'aqui', 'lá', 'já', 'bem', 'porque', 'quando', 'onde', 'como',
    'este', 'esta', 'esse', 'essa', 'aquele', 'aquela', 'você', 'me', 'te', 'lhe', 'nos', 'vem',
    'vou', 'vamos', 'pode', 'posso', 'quero', 'quer', 'diz', 'disse', 'fazer', 'coisa', 'vida',
  ].map((w) => [w, 1])))),
  fr: Object.freeze(Object.fromEntries([
    "c'est", "j'ai", "j'étais", "c'était", "qu'il", "s'il", "n'est", "d'accord", "quelqu'un",
    'je', 'tu', 'elle', 'nous', 'vous', 'ils', 'elles', 'merci', 'bonjour', 'oui', 'très',
    'avec', 'dans', 'pourquoi', 'être', 'alors', 'mais', 'pas', 'tout', 'toute', 'tous', 'rien',
    'quelque', 'chose', 'personne', 'jamais', 'toujours', 'voilà', 'voici', 'bon', 'bien',
    'veux', 'peux', 'faut', 'savoir', 'aller', 'fait', 'faire', 'dit', 'viens', 'allez', 'ouais',
  ].map((w) => [w, 3]).concat([
    'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'et', 'est', 'que', 'qui', 'que', 'sur',
    'pas', 'pour', 'parce', 'moi', 'toi', 'lui', 'leur', 'mon', 'ma', 'mes', 'ton', 'tes', 'son',
    'sa', 'ses', 'notre', 'votre', 'ce', 'cet', 'cette', 'ces', 'il', 'ils', 'on', 'se', 'ne',
    'plus', 'ici', 'là', 'quand', 'comment', 'où', 'pourquoi', 'aussi', 'encore', 'peut', 'être',
  ].map((w) => [w, 1])))),
  de: Object.freeze(Object.fromEntries([
    'ich', 'nicht', 'und', 'danke', 'weiß', 'nein', 'jetzt', 'auch', 'schon', 'sehr', 'warum',
    'mich', 'dich', 'mir', 'dir', 'können', 'muss', 'doch', 'leute', 'quatsch', 'scheiße',
    'habe', 'bin', 'ist', 'war', 'wieder', 'alle', 'keine', 'nichts', 'etwas', 'vielleicht',
    'bitte', 'aber', 'mit', 'für', 'mein', 'meine', 'dein', 'deine', 'sein', 'ihre', 'uns',
    'wirklich', 'natürlich', 'vielen', 'halt', 'mal', 'gut', 'hey', 'sag', 'sagt', 'kommt',
  ].map((w) => [w, 3]).concat([
    'das', 'die', 'der', 'den', 'dem', 'ein', 'eine', 'einen', 'du', 'sie', 'er', 'wir', 'es',
    'ist', 'nicht', 'und', 'aber', 'auch', 'noch', 'nur', 'schon', 'wenn', 'dann', 'so', 'hier',
    'da', 'dort', 'was', 'wer', 'wie', 'wo', 'warum', 'was', 'alles', 'etwas', 'mann', 'frau',
    'ja', 'nein', 'haben', 'ist', 'war', 'werden', 'wird', 'kann', 'will', 'soll', 'machen',
  ].map((w) => [w, 1])))),
  it: Object.freeze(Object.fromEntries([
    'non', 'sono', 'anche', 'perché', 'cosa', 'questo', 'questa', 'quello', 'quella', 'andiamo',
    'grazie', 'ciao', 'subito', 'adesso', 'bene', 'molto', 'niente', 'qualcosa', 'qualcuno',
    'nostro', 'siamo', 'essere', 'posso', 'vuoi', 'vuole', 'devi', 'dai', 'sto', 'stai', 'hai',
    'ho', 'gli', 'nel', 'nella', 'dove', 'quando', 'come', 'che', 'per', 'con', 'una', 'il',
    'lo', 'la', 'le', 'un', 'uno', 'ma', 'se', 'ci', 'vi', 'si', 'mi', 'ti', 'suo', 'sua',
    'tutto', 'tutta', 'tutti', 'ora', 'qui', 'lì', 'uomo', 'donna', 'va', 'oh', 'ehi',
  ].map((w) => [w, 3]).concat([]))),
  nl: Object.freeze(Object.fromEntries([
    'het', 'een', 'niet', 'van', 'ik', 'jij', 'hij', 'wij', 'jullie', 'zijn', 'heb', 'heeft',
    'waren', 'maar', 'dit', 'nog', 'wel', 'goed', 'leuk', 'zou', 'moet', 'zeg', 'iets', 'niets',
    'daar', 'dus', 'toch', 'hoor', 'joh', 'hè', 'allemaal', 'werkelijk', 'natuurlijk', 'even',
    'weten', 'weet', 'kom', 'komt', 'gaan', 'ga', 'doen', 'doe', 'kijk', 'kijk', 'luister',
    'hallo', 'hoi', 'dank', 'alsjeblieft', 'sorry', 'prima', 'stil', 'snappen', 'snap',
  ].map((w) => [w, 3]).concat([
    'de', 'en', 'dat', 'die', 'wat', 'hoe', 'waar', 'waarom', 'nu', 'dan', 'al', 'heel', 'voor',
    'met', 'op', 'in', 'er', 'ze', 'we', 'je', 'mijn', 'jouw', 'zijn', 'haar', 'ons', 'hun',
    'deze', 'dit', 'zo', 'maar', 'omdat', 'want', 'maar', 'heel', 'veel', 'weinig', 'alles',
  ].map((w) => [w, 1])))),
  pl: Object.freeze(Object.fromEntries([
    'się', 'że', 'cię', 'ciebie', 'mnie', 'sobie', 'był', 'była', 'jestem', 'jesteś', 'gdzie',
    'dlaczego', 'teraz', 'już', 'jeszcze', 'tylko', 'bardzo', 'dobrze', 'źle', 'wszystko',
    'coś', 'ktoś', 'powiedział', 'powiedz', 'chodź', 'idź', 'spokojnie', 'uważaj', 'masz',
    'może', 'musisz', 'chcę', 'wiesz', 'wiem', 'dobrze', 'nic', 'niczego', 'człowieku',
    'przepraszam', 'dziękuję', 'proszę', 'wszystko', 'muszę', 'mogę', 'chcesz', 'chce',
  ].map((w) => [w, 3]).concat([
    'nie', 'jest', 'to', 'na', 'do', 'ja', 'ty', 'on', 'ona', 'my', 'wy', 'oni', 'mi', 'ci',
    'co', 'jak', 'kiedy', 'ale', 'lub', 'albo', 'tak', 'nie', 'dobra', 'okej', 'hej', 'pa',
  ].map((w) => [w, 1])))),
  tr: Object.freeze(Object.fromEntries([
    'sen', 'için', 'değil', 'evet', 'hayır', 'teşekkür', 'ederim', 'çok', 'şey', 'nasıl',
    'şimdi', 'neden', 'tamam', 'benim', 'senin', 'bizim', 'yok', 'olacak', 'oldu', 'kötü',
    'gerçekten', 'belki', 'tabii', 'peki', 'hadi', 'abla', 'kardeşim', 'annem', 'babam',
    'seni', 'bana', 'sana', 'onu', 'bunu', 'gidiyorum', 'geliyorum', 'bir şey', 'her şey',
    'affedersin', 'özür', 'dilerim', 'iyi', 'günler', 'hoş', 'geldin', 'nerede', 'niye',
  ].map((w) => [w, 3]).concat([
    'bir', 'ben', 'ama', 'mi', 'mı', 'var', 'iyi', 'gel', 'git', 'bak', 'kim', 'ne', 'de',
    'da', 'ki', 'ise', 'gibi', 'kadar', 'daha', 'en', 'böyle', 'şöyle', 'öyle', 'bunu', 'şunu',
  ].map((w) => [w, 1])))),
  vi: Object.freeze(Object.fromEntries([
    'không', 'của', 'được', 'tôi', 'bạn', 'chúng', 'gì', 'rồi', 'ừ', 'vâng', 'cảm', 'ơn',
    'đây', 'kia', 'vậy', 'về', 'nhưng', 'hoặc', 'nếu', 'cần', 'muốn', 'biết', 'nói', 'làm',
    'lấy', 'vào', 'xuống', 'người', 'nhà', 'cái', 'mày', 'tao', 'đâu', 'nhỉ', 'nhé', 'đấy',
    'này', 'những', 'các', 'điều', 'khi', 'đang', 'đã', 'sẽ', 'phải', 'thế', 'thôi', 'à',
  ].map((w) => [w, 3]).concat([
    'là', 'có', 'nó', 'và', 'cho', 'đi', 'tại', 'ra', 'the', 'một', 'hai', 'ba', 'gặp', 'đến',
  ].map((w) => [w, 1])))),
  id: Object.freeze(Object.fromEntries([
    'yang', 'tidak', 'dengan', 'untuk', 'saya', 'kamu', 'apa', 'ini', 'itu', 'sudah', 'juga',
    'bisa', 'akan', 'dari', 'kita', 'mereka', 'banget', 'sih', 'deh', 'dong', 'nggak', 'gak',
    'udah', 'aja', 'saja', 'gimana', 'kenapa', 'nih', 'tuh', 'punya', 'mau', 'pergi', 'pulang',
    'sekarang', 'nanti', 'tadi', 'harus', 'jangan', 'boleh', 'pasti', 'mungkin', 'terima',
    'kasih', 'maaf', 'tolong', 'baik', 'memang', 'begitu', 'seperti', 'kalau', 'sudah',
  ].map((w) => [w, 3]).concat([
    'ada', 'dan', 'dia', 'oke', 'baik', 'ya', 'sama', 'ke', 'di', 'kali', 'nak', 'kau', 'aku',
  ].map((w) => [w, 1])))),
  ro: Object.freeze(Object.fromEntries([
    'și', 'în', 'mai', 'sunt', 'foarte', 'bine', 'rău', 'noi', 'acum', 'atunci', 'că', 'cum',
    'unde', 'când', 'pentru', 'prin', 'doar', 'toate', 'ceva', 'cineva', 'nimic', 'mulțumesc',
    'scuze', 'stai', 'vino', 'domnule', 'dragă', 'mamă', 'tată', 'frate', 'vorbești', 'știu',
    'vreau', 'pot', 'trebuie', 'mergem', 'haideti', 'haidem', 'lasă', 'uita', 'uitați', 'băiat',
  ].map((w) => [w, 3]).concat([
    'nu', 'este', 'un', 'o', 'ce', 'de', 'cu', 'pe', 'am', 'ai', 'e', 'la', 'tu', 'el', 'ea',
    'voi', 'ei', 'dar', 'da', 'hai', 'tot', 'toate', 'face', 'sunt', 'prin', 'dinspre',
  ].map((w) => [w, 1])))),
  hu: Object.freeze(Object.fromEntries([
    'hogy', 'van', 'ez', 'ők', 'csak', 'még', 'már', 'nagyon', 'jó', 'rossz', 'nincs', 'kell',
    'lehet', 'tudom', 'szeretlek', 'kösz', 'köszönöm', 'nekem', 'neki', 'akkor', 'most', 'itt',
    'ott', 'miért', 'hogyan', 'kinek', 'engem', 'téged', 'magad', 'magam', 'vagyok', 'vagy',
    'volt', 'lesz', 'szíves', 'bocsánat', 'rendben', 'gyere', 'menj', 'állj', 'figyelj',
    'hagyj', 'anya', 'isten', 'istenem', 'seggfej', 'bazdmeg', 'semmi', 'minden', 'ember',
  ].map((w) => [w, 3]).concat([
    'egy', 'az', 'nem', 'mi', 'te', 'ő', 'de', 'ha', 'mit', 'nincs', 'nincs', 'apa', 'csak',
  ].map((w) => [w, 1])))),
  cs: Object.freeze(Object.fromEntries([
    'že', 'jsem', 'jsi', 'jsme', 'ano', 'dobře', 'díky', 'prosím', 'proč', 'teď', 'už', 'ještě',
    'jen', 'jenom', 'hodně', 'všechno', 'něco', 'někdo', 'říkal', 'povídej', 'pojď', 'pozor',
    'mám', 'máš', 'musíš', 'chci', 'vím', 'víš', 'mě', 'sobě', 'tobě', 'mně', 'všichni',
    'tady', 'cloveče', 'člověče', 'bože', 'dovol', 'nemusíš', 'nemůžu', 'nemusim', 'prosím',
  ].map((w) => [w, 3]).concat([
    'je', 'to', 'ne', 'na', 'se', 'ale', 'co', 'jak', 'kde', 'kdy', 'nic', 'moc', 'tam', 'tak',
    'ano', 'mě', 'tě', 'byl', 'byla',
  ].map((w) => [w, 1])))),
  sv: Object.freeze(Object.fromEntries([
    'och', 'det', 'är', 'jag', 'han', 'hon', 'inte', 'ett', 'som', 'då', 'nej', 'tack', 'hej',
    'dålig', 'vad', 'hur', 'vart', 'varför', 'när', 'här', 'bara', 'också', 'alltid', 'aldrig',
    'kanske', 'säga', 'gör', 'gick', 'ska', 'tycker', 'dig', 'mig', 'sig', 'oss', 'jätte',
    'ingen', 'inget', 'något', 'någon', 'allt', 'ingenting', 'förlåt', 'ursäkta', 'snälla',
    'kommer', 'går', 'ser', 'tror', 'vet', 'tar', 'tar',
  ].map((w) => [w, 3]).concat([
    'att', 'du', 'vi', 'ni', 'de', 'en', 'på', 'för', 'med', 'av', 'till', 'men', 'om', 'så',
    'nu', 'ja', 'bra', 'var', 'kan', 'vill', 'vet', 'min', 'din', 'mitt', 'ditt', 'denna',
  ].map((w) => [w, 1])))),
  no: Object.freeze(Object.fromEntries([
    'og', 'jeg', 'ikke', 'nei', 'takk', 'hei', 'dårlig', 'hva', 'hvordan', 'hvorfor', 'også',
    'alltid', 'aldri', 'kanskje', 'gjøre', 'gjør', 'deg', 'seg', 'dere', 'dette', 'hadde',
    'blitt', 'fikk', 'noe', 'noen', 'ingenting', 'forsvinn', 'unnskyld', 'snill', 'hvem',
    'helt', 'skjer', 'tror', 'ser', 'vet', 'tar', 'gikk', 'gjort', 'vært', 'skal',
  ].map((w) => [w, 3]).concat([
    'er', 'det', 'en', 'et', 'som', 'på', 'for', 'med', 'til', 'men', 'om', 'så', 'nå', 'ja',
    'bra', 'hvor', 'når', 'her', 'der', 'bare', 'si', 'gå', 'kommer', 'skal', 'vil', 'kan',
    'vet', 'meg', 'min', 'din', 'den', 'var', 'har', 'får',
  ].map((w) => [w, 1])))),
  da: Object.freeze(Object.fromEntries([
    'jeg', 'ikke', 'nej', 'tak', 'hej', 'dårlig', 'hvad', 'hvordan', 'hvorfor', 'også',
    'altid', 'aldrig', 'måske', 'sige', 'gøre', 'gør', 'jer', 'denne', 'havde', 'bliver',
    'fik', 'noget', 'nogen', 'intet', 'undskyld', 'venligst', 'hvem', 'sker', 'tror', 'ser',
    'ved', 'gik', 'gjort', 'været', 'skal', 'får', 'farvel', 'hej hej',
  ].map((w) => [w, 3]).concat([
    'og', 'er', 'det', 'en', 'et', 'som', 'på', 'for', 'med', 'til', 'men', 'om', 'så', 'nu',
    'ja', 'god', 'hvor', 'når', 'her', 'der', 'bare', 'kommer', 'vil', 'kan', 'mig', 'dig',
    'min', 'din', 'den', 'var', 'har',
  ].map((w) => [w, 1])))),
  fi: Object.freeze(Object.fromEntries([
    'ei', 'ole', 'minä', 'sinä', 'hän', 'mutta', 'että', 'koska', 'nyt', 'sitten', 'vielä',
    'vain', 'myös', 'hyvin', 'huono', 'mikä', 'mitä', 'missä', 'milloin', 'miksi', 'tässä',
    'tuolla', 'täältä', 'kyllä', 'kiitos', 'anteeksi', 'puhu', 'katso', 'kuule', 'tiedän',
    'osaan', 'voin', 'minun', 'sinun', 'hänen', 'meidän', 'tämä', 'nämä', 'ollut', 'menee',
    'mitään', 'ei mitään', 'antaa', 'mennään', 'heti', 'no', 'joo', 'eiku', 'kuule',
  ].map((w) => [w, 3]).concat([
    'on', 'me', 'te', 'he', 'se', 'ne', 'ja', 'tai', 'kun', 'jo', 'hyvä', 'tuo', 'nuo', 'oli',
    'tuli', 'tulla', 'mene', 'tule', 'on',
  ].map((w) => [w, 1])))),
});
// Diacritic jackpot rules — a run of these glyphs is near-proof of its
// language regardless of words (loanwords never carry them): ąęłśżźć (pl),
// őű (hu — unique in Europe), ğşı (tr), đơưă (vi), ñ (es), ãõç (pt),
// äöüß (de), åøæ (da/no), řěů (cs), āēģīņļšžč (lv), ąčęėšųūž (lt), õ (et).
const LATIN_DIACRITICS = Object.freeze({
  pl: /[ąćęłńśźż]/g, hu: /[őű]/g, tr: /[ğşı]/g, vi: /[ơưăđ]/g, es: /ñ/g,
  pt: /[ãõ]/g, de: /[äöüß]/g, cs: /[řěůťďň]/g, da: /[æø]/g, no: /[æø]/g,
  ro: /[ășțâ]/g, lv: /[ģīņļšžč]/g, lt: /[ąčęėšųūž]/g, et: /õ/g, sk: /[ĺľŕťž]/g,
  sl: /[čšž]/g, hr: /[čćžđš]/g, bs: /[čćžđš]/g, sq: /[ëç]/g, tl: /[ñ]/g, is: /[þðæö]/g,
  sv: /å/g, fi: /å/g, ca: /ç/g, fr: /ç/g, eu: /[ñ]/g, tr2: null,
});
// Token census → per-language scores. Returns null when the sample carries
// too little conversational text to judge (short files, music cues, credits).
const LATIN_TOKEN_RE = /[a-zà-öø-ÿā-žă-șą-žğışőűþðæ]+(?:'[a-zà-öø-ÿā-žă-șą-žğışőűþðæ]+)?/g;
export function detectLatinLanguage(text) {
  const s = String(text || '').toLowerCase();
  if (!s) return null;
  const counts = new Map();
  let tokens = 0;
  for (const m of s.matchAll(LATIN_TOKEN_RE)) {
    const w = m[0];
    tokens++;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  if (tokens < 60) return null;            // not enough dialogue to judge
  const scores = {};
  for (const [lang, prof] of Object.entries(LATIN_PROFILES)) {
    let score = 0, hits = 0;
    for (const [w, wt] of Object.entries(prof)) {
      const c = counts.get(w);
      if (c) { score += Math.min(c, 10) * wt; hits++; }
    }
    if (hits >= 4) scores[lang] = score;   // ≥4 distinct profile words fired
  }
  // Diacritic boosters: every 3 occurrences ≈ one distinctive word (×3).
  for (const [lang, re] of Object.entries(LATIN_DIACRITICS)) {
    if (!re) continue;
    const m = s.match(re);
    if (m && m.length >= 3) scores[lang] = (scores[lang] || 0) + Math.min(m.length, 40);
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  if (!ranked.length || !ranked[0][1]) return null;
  return { best: ranked[0][0], score: ranked[0][1], scores, tokens };
}
// Family mapping: detection lands on the BASE code; claims in the same
// family never flip (es-419↔es, pt-br↔pt — regional variants of one
// language are not mislabels).
const LATIN_FAMILY_BASE = Object.freeze({ es: 'es', 'es-419': 'es', pt: 'pt', 'pt-br': 'pt' });
// pt-family refinement: BR markers (você/tá/né/gente class — measured in the
// profile above) vs the tu-form of European Portuguese in the sample.
const PT_BR_MARKERS = /\b(vocês?|tá|tô|né|gente|cadê|brigado|valeu|obrigad[oa]|a gente|tá bom)\b/gi;
function ptFamilyTarget(sample) {
  const br = (String(sample || '').match(PT_BR_MARKERS) || []).length;
  return br >= 2 ? 'pt-br' : 'pt';
}
// Verdict overlay for Latin-script claims: run the word census, relabel to
// the winner ONLY when it is decisive — winner ≥ minScore AND ≥2.2× the
// claimed language's score AND ≥14 points clear of it. Never drops (the
// owner doctrine from Task 315 stands: relabeled tracks keep shipping under
// their true name). Languages without profiles cannot win.
const LATIN_FLIP_MIN_SCORE = 24;
export function latinVerdictFor(claimed, sampleText) {
  const det = detectLatinLanguage(sampleText);
  if (!det) return null;
  const claimedBase = LATIN_FAMILY_BASE[String(claimed || '').toLowerCase()] || String(claimed || '').toLowerCase();
  const claimedScore = det.scores[claimedBase] || 0;
  let best = det.best, bestScore = det.score;
  if (!best || bestScore < LATIN_FLIP_MIN_SCORE) return null;
  if (best === claimedBase) return null;                       // claim confirmed
  if (claimedScore > 0 && !(bestScore >= claimedScore * 2.2 && bestScore >= claimedScore + 14)) return null;
  // pt-family refinement: the winner code lands on pt or pt-br by markers.
  if (best === 'pt') best = ptFamilyTarget(sampleText);
  if (LATIN_FAMILY_BASE[best] === claimedBase) return null;    // same family (es-419/es, pt-br/pt)
  return { relabel: best };
}
// Verdict for ONE candidate against its claimed language:
//   { keep: true, relabel?: code } | { keep: false, why }
// langSet (wanted languages) steers FAMILY relabels to a selected member
// (e.g. secondary=ar) and the family head is the fallback: Task 315 measured
// natsuki shipping 9 Arabic-script + 1 Devanagari + 2 Han files inside its
// 'en' bucket (Obsession tt37287335 — the user's screenshots: track labeled
// English rendering Arabic). Arabic script is shared by ar/fa/ur/ps — not
// uniquely decodable — and the old r20 drop starved the dual engine of its
// secondary candidates ("still no dual subtitles"): an honest label always
// beats both the lie and the silent removal.
// Task 644: the stocked-language catalog became an explicit parameter — the
// ONE subtitleProviders-side dependency of the gate (SUB_LANG_BY_CODE there).
// In-process callers bind the real catalog via the wrapper in
// subtitleProviders.js; the worker receives the stocked codes over the verify
// message. The law is unchanged: a Latin-census relabel ships ONLY when the
// target is a language this addon stocks. No catalog = cannot confirm stocked
// = no relabel (the strict direction — never relabel to an unknown code).
function stockedHas(stockedByCode, code) {
  if (!stockedByCode) return false;
  if (stockedByCode instanceof Set) return stockedByCode.has(code);
  return !!stockedByCode[code];
}
function verdictForCandidate(claimed, sampleText, langSet = null, stockedByCode = null) {
  const det = detectSubLanguage(sampleText);
  if (!det) return { keep: true };                       // no evidence → keep
  const okScripts = scriptFamilyOfClaimed(claimed) || [];
  if (det.code) {
    if (det.code === String(claimed || '').toLowerCase()) return { keep: true };
    // unique-script content — the claim is provable either way
    const detFam = det.code === 'ja' ? 'ja' : det.code;
    if (okScripts.includes(detFam) || (det.code === 'ja' && okScripts.includes('han'))) return { keep: true };
    return { keep: true, relabel: det.code };            // RELABEL to the detected truth
  }
  if (det.family) {
    if (okScripts.includes(det.family)) return { keep: true };
    // Task 315: family detections RELABEL — to the wanted family member when
    // one is selected (feeds the dual engine its real secondary candidates),
    // else to the family head. Never drop: these files already shipped under
    // a false "English" claim, so honest relabeling must not silently remove
    // a track the user was watching (the user ask: "showing english label but
    // showing arabic subtitle language — fix it to show real name"). The head
    // is a documented approximation (ar for the arabic family, ru for
    // cyrillic, zh for Han, hi for Devanagari) — strictly more honest than
    // the claim it corrects.
    const members = SCRIPT_FAMILY_CODES[det.family] || [];
    const target = (langSet && members.find((m) => langSet.has(m))) || members[0];
    if (target) return { keep: true, relabel: target };
    return { keep: false, why: `claimed ${claimed} but content is ${det.family}-script` };
  }
  if (det.latin) {
    // Task 317: Latin-vs-Latin discrimination FIRST — the script census can
    // never disprove a Latin claim (en/es/pt/… share the alphabet), but the
    // user's picker was full of exactly that class (Portuguese/Spanish cues
    // under "English" labels, img_5241/5242). The word census relabels only
    // on a decisive margin; conservative by construction (see
    // latinVerdictFor) and never drops.
    const lv = latinVerdictFor(claimed, sampleText);
    if (lv?.relabel && stockedHas(stockedByCode, lv.relabel)) return { keep: true, relabel: lv.relabel };
    if (!okScripts.length || okScripts.includes('latin')) return { keep: true };
    return { keep: false, why: `claimed ${claimed} but content is Latin script` };
  }
  return { keep: true };
}
// Task 320: content-clone fingerprint — normalize the cue text (strip SRT/VTT
// timing lines, cue indices, markup, whitespace, punctuation) and hash what
// remains together with the file size bucket. Two release copies of the SAME
// subtitle hash identically even when their timestamps/cue-splitting differ;
// genuinely different translations/syncs never collide (different words).
export function contentFingerprint(sampleText, byteLen) {
  try {
    const text = String(sampleText || '')
      .replace(/^\uFEFF/, '')
      .replace(/\r/g, '\n')
      .split('\n')
      .filter((line) => {
        const t = line.trim();
        if (!t) return false;
        if (/^\d+$/.test(t)) return false;                       // SRT cue index
        if (/^\d{1,2}:\d{2}(:\d{2})?[.,]\d{1,3}\s*-->\s*\d{1,2}:\d{2}(:\d{2})?[.,]\d{1,3}$/.test(t)) return false; // timing
        if (/^(WEBVTT|NOTE|STYLE)\b/i.test(t)) return false;     // VTT headers
        return true;
      })
      .join('\n')
      .toLowerCase()
      .replace(/<[^>]+>/g, '')                                   // markup
      .replace(/\{[^}]*\}/g, '')                                 // ASS/SSA tags
      .replace(/[\s\p{P}\p{S}]+/gu, ' ')                          // punct/space jitter
      .trim();
    return `f:${byteLen}:${crypto.createHash('sha1').update(text).digest('hex').slice(0, 20)}`;
  } catch { return null; }
}

export { verdictForCandidate };

// Task 644: the verify-sample law as the ONE shared definition. This is the
// EXACT slicing runOne executed in-process through 1.9.463 (head 16KB from
// byte 0 + mid 16KB from 30% of the probed buffer, joined by \n, decoded
// through decodeSubtitleText — BOM/UTF-16/UTF-8-arbitration/latin1-aware).
// The worker verify protocol and the degraded-env legacy path both consume
// THIS function, so the census and the fingerprint always see the same
// sample they saw before the move, byte for byte.
export function probeSampleOf(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf ?? ''), 'utf8');
  const head = decodeSubtitleText(b.slice(0, 16384));
  const midStart = Math.min(b.length, Math.floor(b.length * 0.3));
  const mid = decodeSubtitleText(b.slice(midStart, midStart + 16384));
  return `${head}\n${mid}`;
}

// ─── Task 647: the SLICE-BEFORE-POST law — probeSampleOf's wire form ───
// The Task-645 0.1-CPU profile NAMED the residual storm owner: runOne's
// verify marshal shipped the ENTIRE unsliced probe-response body through
// verifyViaWorker postMessage (20.8s self + 27.6s GC #1 — the 200+full-body
// upstream class structured-clones multi-hundred-KB buffers per candidate at
// storm concurrency; the Task-635e 64KB Range bounds only the REQUEST). The
// verify math reads ONLY the head 16KB + the mid 16KB @30% + the total byte
// length, so the parent slices FIRST and ships ≤32KB + a length; the worker
// reconstructs the byte-identical sample from the slices. Byte-identity is
// exact by construction: verifySlicesOf returns copies of the EXACT two
// slices probeSampleOf would decode, and probeSampleFromSlices runs the same
// decodeSubtitleText on them — probeSampleOf(buf) ===
// probeSampleFromSlices(verifySlicesOf(buf)), pinned in
// task647_owner_fixes_unit across every fixture class (UTF-8, CP1252,
// UTF-16LE, mid-slice-only evidence).
// COPIES, not views: a postMessage'd Buffer view can drag its whole backing
// store through the structured clone — the exact multi-hundred-KB class this
// law kills — and copies let the big upstream body be GC'd immediately after.
export function verifySlicesOf(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf ?? ''), 'utf8');
  const midStart = Math.min(b.length, Math.floor(b.length * 0.3));
  return {
    head: Buffer.from(b.slice(0, 16384)),
    mid: Buffer.from(b.slice(midStart, midStart + 16384)),
    totalLen: b.length,
  };
}

// The worker-side reconstruction — the ONE shared decode law applied to the
// shipped slices. totalLen rides the verify message only for the fingerprint
// (contentFingerprint(sample, buf.length)); the sample itself is head+mid.
// Input law: worker_threads postMessage delivers Buffers as plain Uint8Array
// VIEWS — a String() fallback would read them as "1,2,3..." number soup and
// silently lose the census evidence (the exact failure the C1 pin caught) —
// so every ArrayBufferView is byte-copied through Buffer.from(view).
function asBytes(x) {
  if (Buffer.isBuffer(x)) return x;
  if (ArrayBuffer.isView(x)) return Buffer.from(x.buffer, x.byteOffset, x.byteLength);
  return Buffer.from(String(x ?? ''), 'utf8');
}
export function probeSampleFromSlices(head, mid) {
  const h = asBytes(head);
  const m = asBytes(mid);
  return `${decodeSubtitleText(h)}\n${decodeSubtitleText(m)}`;
}
