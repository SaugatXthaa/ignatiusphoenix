#!/usr/bin/env node
// Task 147: pantyflix zero-diagnosis — reproduce the addon's exact fetch path
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

// Fetcher from the addon (https.request h1 family:4 — Task 49 transport)
const { Fetcher } = await import('/home/z/my-project/phoenix-analysis/src/utils/Fetcher.js');
const fetcher = new Fetcher();
console.log('Fetcher instantiated');

const ctx = { hostUrl: new URL('http://127.0.0.1:7167'), id: 't147', ip: '127.0.0.1', config: {} };
const apiUrl = new URL('https://pantyflix.org/api/streamrip/download?type=movie&id=27205');

const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(fetcher)).filter(k => typeof fetcher[k] === "function");
console.log('static methods:', methods);

if (fetcher.text) {
  try {
    const text = await fetcher.text(ctx, apiUrl, { timeout: 15000, headers: { Accept: 'application/json', Referer: 'https://pantyflix.org/' } });
    console.log('Fetcher.text OK len=', text.length, 'first:', text.slice(0, 120));
    try { const j = JSON.parse(text); console.log('JSON ok:', j.ok, 'downloads:', j.downloads?.length); } catch (e) { console.log('JSON PARSE FAIL:', e.message, '— body head:', text.slice(0, 300)); }
  } catch (e) {
    console.log('Fetcher.text THREW:', e?.message, '| status:', e?.status || e?.statusCode || '-', '| code:', e?.code || '-');
  }
}
