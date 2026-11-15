#!/usr/bin/env node
// Task 570 — imdb.su deep-dive: how does the site play a title? Find its
// player page, embedded JS, and API endpoints. Read-only.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const get = async (url, hdrs = {}) => {
  const r = await gotScraping({
    url, headers: { 'User-Agent': UA, ...hdrs },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    throwHttpErrors: false, timeout: { request: 20000 }, followRedirect: true,
  });
  return r;
};

// 1. Home page — list script srcs + any api references
const home = await get('https://imdb.su/');
const body = String(home.body || '');
console.log('=== HOME', home.statusCode, body.length, 'B ===');
const scripts = [...body.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
console.log('scripts:', JSON.stringify(scripts, null, 1).slice(0, 800));
const apiMentions = [...new Set([...body.matchAll(/['"](\/api[^'"]{0,80}|https?:\/\/[^'"]{0,100}api[^'"]{0,80})['"]/g)].map((m) => m[1]))];
console.log('api mentions:', JSON.stringify(apiMentions.slice(0, 30), null, 1));
const linkPaths = [...new Set([...body.matchAll(/href="(\/[^"]{1,60})"/g)].map((m) => m[1]))];
console.log('sample links:', JSON.stringify(linkPaths.slice(0, 25), null, 1));
// search form?
const forms = [...body.matchAll(/<form[^>]*>[\s\S]{0,300}?<\/form>/g)].map((m) => m[0].replace(/\s+/g, ' ').slice(0, 200));
console.log('forms:', JSON.stringify(forms, null, 1).slice(0, 600));
