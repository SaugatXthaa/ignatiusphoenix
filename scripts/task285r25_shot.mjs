#!/usr/bin/env node
// r25 evidence shots: Overview card (fresh + after changes + signed-in).
import { chromium } from "playwright";
const BASE = process.env.BASE || "http://127.0.0.1:7251";
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
await page.waitForSelector('[data-recent-changes="1"]', { timeout: 30000 });
await page.screenshot({ path: "/tmp/r25_fresh.png", fullPage: false });
// make changes → rows
await page.click('button:has-text("Sources")');
await page.waitForSelector(".provider-grid");
await page.locator(".provider-grid .provider-card").first().click();
await page.waitForTimeout(1000);
await page.click('button:has-text("Playback")');
await page.locator("button", { hasText: "45s" }).first().click();
await page.waitForTimeout(1000);
await page.click('button:has-text("Overview")');
await page.waitForTimeout(400);
await page.screenshot({ path: "/tmp/r25_changes.png", fullPage: false });
console.log("shots saved");
await browser.close();
