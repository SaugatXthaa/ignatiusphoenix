#!/usr/bin/env node
import { gotScraping } from 'got-scraping';
const post = process.argv[2] || 'https://moviesmod.ai.in/download-practical-magic-1998-english-480p-720p-1080p/';
const r = await gotScraping({ url: post, timeout: { request: 25000 }, throwHttpErrors: false, headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36' } });
const links = [...new Set([...String(r.body).matchAll(/href="(https?:\/\/en\.thenaukriadda\.in\/[^"]+)"/g)].map(m => m[1]))];
console.log('status', r.statusCode, 'sid links:', links.length);
links.forEach(l => console.log(l));
