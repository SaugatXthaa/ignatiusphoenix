// src/utils/language.js

import { CountryCode } from '../types.js';

const countryCodeMap = {
  multi: { language: 'Multi', flag: '🌐', iso639: undefined },
  al: { language: 'Albanian', flag: '🇦🇱', iso639: 'alb' },
  am: { language: 'Amharic', flag: '🇪🇹', iso639: 'amh' },
  ar: { language: 'Arabic', flag: '🇸🇦', iso639: 'ara' },
  az: { language: 'Azerbaijani', flag: '🇦🇿', iso639: 'aze' },
  be: { language: 'Belarusian', flag: '🇧🇾', iso639: 'bel' },
  bg: { language: 'Bulgarian', flag: '🇧🇬', iso639: 'bul' },
  bl: { language: 'Bengali', flag: '🇮🇳', iso639: 'ben' },
  bn: { language: 'Bengali', flag: '🇧🇩', iso639: 'ben' },
  cs: { language: 'Czech', flag: '🇨🇿', iso639: 'ces' },
  cy: { language: 'Welsh', flag: '🇬🇧', iso639: 'cym' },
  da: { language: 'Danish', flag: '🇩🇰', iso639: 'dan' },
  de: { language: 'German', flag: '🇩🇪', iso639: 'ger' },
  el: { language: 'Greek', flag: '🇬🇷', iso639: 'gre' },
  en: { language: 'English', flag: '🇺🇸', iso639: 'eng' },
  eo: { language: 'Esperanto', flag: '', iso639: 'epo' },
  es: { language: 'Castilian Spanish', flag: '🇪🇸', iso639: 'spa' },
  et: { language: 'Estonian', flag: '🇪🇪', iso639: 'est' },
  fa: { language: 'Persian', flag: '🇮🇷', iso639: 'fas' },
  fi: { language: 'Finnish', flag: '🇫🇮', iso639: 'fin' },
  fr: { language: 'French', flag: '🇫🇷', iso639: 'fra' },
  ga: { language: 'Irish', flag: '🇮🇪', iso639: 'gle' },
  gu: { language: 'Gujarati', flag: '🇮🇳', iso639: 'guj' },
  he: { language: 'Hebrew', flag: '🇮🇱', iso639: 'heb' },
  hi: { language: 'Hindi', flag: '🇮🇳', iso639: 'hin' },
  hr: { language: 'Croatian', flag: '🇭🇷', iso639: 'hrv' },
  ht: { language: 'Haitian Creole', flag: '🇭🇹', iso639: 'hat' },
  hy: { language: 'Armenian', flag: '🇦🇲', iso639: 'hye' },
  hu: { language: 'Hungarian', flag: '🇭🇺', iso639: 'hun' },
  id: { language: 'Indonesian', flag: '🇮🇩', iso639: 'ind' },
  it: { language: 'Italian', flag: '🇮🇹', iso639: 'ita' },
  ja: { language: 'Japanese', flag: '🇯🇵', iso639: 'jpn' },
  kk: { language: 'Kazakh', flag: '🇰🇿', iso639: 'kaz' },
  km: { language: 'Khmer', flag: '🇰🇭', iso639: 'khm' },
  kn: { language: 'Kannada', flag: '🇮🇳', iso639: 'kan' },
  ko: { language: 'Korean', flag: '🇰🇷', iso639: 'kor' },
  ku: { language: 'Kurdish', flag: '', iso639: 'kur' },
  lb: { language: 'Luxembourgish', flag: '🇱🇺', iso639: 'ltz' },
  lt: { language: 'Lithuanian', flag: '🇱🇹', iso639: 'lit' },
  lv: { language: 'Latvian', flag: '🇱🇻', iso639: 'lav' },
  mk: { language: 'Macedonian', flag: '🇲🇰', iso639: 'mkd' },
  ml: { language: 'Malayalam', flag: '🇮🇳', iso639: 'mal' },
  mr: { language: 'Marathi', flag: '🇮🇳', iso639: 'mar' },
  ms: { language: 'Malay', flag: '🇲🇾', iso639: 'msa' },
  mt: { language: 'Maltese', flag: '🇲🇹', iso639: 'mlt' },
  my: { language: 'Burmese', flag: '🇲🇲', iso639: 'mya' },
  mx: { language: 'Latin American Spanish', flag: '🇲🇽', iso639: 'spa' },
  ne: { language: 'Nepali', flag: '🇳🇵', iso639: 'nep' },
  new: { language: 'Newari (Nepal Bhasa)', flag: '🇳🇵', iso639: 'new' },
  nl: { language: 'Dutch', flag: '🇳🇱', iso639: 'nld' },
  no: { language: 'Norwegian', flag: '🇳🇴', iso639: 'nor' },
  pa: { language: 'Punjabi', flag: '🇮🇳', iso639: 'pan' },
  pl: { language: 'Polish', flag: '🇵🇱', iso639: 'pol' },
  pt: { language: 'Portuguese', flag: '🇧🇷', iso639: 'por' },
  ro: { language: 'Romanian', flag: '🇷🇴', iso639: 'ron' },
  ru: { language: 'Russian', flag: '🇷🇺', iso639: 'rus' },
  si: { language: 'Sinhala', flag: '🇱🇰', iso639: 'sin' },
  sk: { language: 'Slovak', flag: '🇸🇰', iso639: 'slk' },
  sl: { language: 'Slovenian', flag: '🇸🇮', iso639: 'slv' },
  so: { language: 'Somali', flag: '🇸🇴', iso639: 'som' },
  sq: { language: 'Albanian', flag: '🇦🇱', iso639: 'sqi' },
  sr: { language: 'Serbian', flag: '🇷🇸', iso639: 'srp' },
  sv: { language: 'Swedish', flag: '🇸🇪', iso639: 'swe' },
  sw: { language: 'Swahili', flag: '🇰🇪', iso639: 'swa' },
  ta: { language: 'Tamil', flag: '🇮🇳', iso639: 'tam' },
  te: { language: 'Telugu', flag: '🇮🇳', iso639: 'tel' },
  th: { language: 'Thai', flag: '🇹🇭', iso639: 'tha' },
  tl: { language: 'Filipino', flag: '🇵🇭', iso639: 'tgl' },
  tr: { language: 'Turkish', flag: '🇹🇷', iso639: 'tur' },
  uk: { language: 'Ukrainian', flag: '🇺🇦', iso639: 'ukr' },
  ur: { language: 'Urdu', flag: '🇵🇰', iso639: 'urd' },
  uz: { language: 'Uzbek', flag: '🇺🇿', iso639: 'uzb' },
  vi: { language: 'Vietnamese', flag: '🇻🇳', iso639: 'vie' },
  zh: { language: 'Chinese', flag: '🇨🇳', iso639: 'zho' },
  zt: { language: 'Traditional Chinese', flag: '🇹🇼', iso639: 'zho' },
};

export const flagFromCountryCode = (cc) => countryCodeMap[cc]?.flag || '';
export const languageFromCountryCode = (cc) => countryCodeMap[cc]?.language || cc;
export const iso639FromCountryCode = (cc) => countryCodeMap[cc]?.iso639;
// Task 303: read access for sources that resolve upstream language names to
// our canonical codes (Aether's fem truncated-lang alias table) — display
// names/flags stay single-sourced here.
export const countryCodeTable = countryCodeMap;

export const findCountryCodes = (value) => {
  if (!value) return [];
  const result = [];
  for (const cc in countryCodeMap) {
    if (result.includes(cc)) continue;
    if (value.includes(countryCodeMap[cc].language)) result.push(cc);
  }
  // Task 652: the grounded map expansion introduced names that are strict
  // substrings of longer names ('Malay' ⊂ 'Malayalam', 'Chinese' ⊂
  // 'Traditional Chinese') — a text mentioning the longer name
  // would now ALSO match the shorter entry ('ms' on every Malayalam title).
  // A match is dropped when ANOTHER matched entry's name strictly
  // superstrings it: the title's longest naming wins; whole-word matches
  // and the legacy equal-name pair behavior (bl/bn Bengali, al/sq Albanian)
  // are unchanged.
  return result.filter((cc) => {
    const name = countryCodeMap[cc].language;
    return !result.some((other) => {
      if (other === cc) return false;
      const otherName = countryCodeMap[other].language;
      return otherName.length > name.length && otherName.includes(name);
    });
  });
};
