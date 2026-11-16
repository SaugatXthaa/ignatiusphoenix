#!/usr/bin/env node
// Task 582 visual shots — extended + mini bars with the .60 hook floor.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }
const ROOT = '/home/z/my-project/phoenix-analysis';
const PORT = '7395';
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT }, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', () => {}); server.stderr.on('data', () => {});
for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok) break; } catch {} }

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 60000 });
const gate = await page.$('.legal-consent-btn');
if (gate) { await gate.tap(); await sleep(600); }
await page.waitForSelector('.sidebar-nav', { timeout: 30000, state: 'attached' });
await sleep(700);
// phone: open the drawer via topbar three-dot, then extend via head three-dot
await page.tap('.topbar-hamburger');
await sleep(800);
const collapse = await page.$('.collapse-btn');
if (collapse) { await collapse.tap(); await sleep(950); }
await page.screenshot({ path: '/tmp/render/task582_ext_shot.png' });
// shrink to mini via a click pick on Overview
const rows = await page.$$('.nav-item');
await rows[0].tap();
await sleep(1300);
await page.screenshot({ path: '/tmp/render/task582_mini_shot.png' });
await browser.close();
server.kill('SIGKILL');
console.log('shots saved');
