// Task 572: unit-drive filterDeadHlsStreams unprovenDrops verdict classes.
import { filterDeadHlsStreams } from '/home/z/my-project/phoenix-analysis/src/source/nuvioHelpers.js';

const unproven = [{ url: 'https://dns-dead-host-px572.invalid/hls/a/master.m3u8', headers: { Referer: 'https://x.test/' }, title: 'unproven-class' }];
const ipclass = [{ url: 'https://httpbin.org/status/403', headers: {}, title: 'ip-class-403' }]; // answers 403 → ip-class unproven

const t0 = Date.now();
const keepDefault = await filterDeadHlsStreams(unproven, { timeoutMs: 2500, budgetMs: 20000 });
console.log('default (fail-open) unproven →', keepDefault.length, 'kept (expect 1)');
const dropFlag = await filterDeadHlsStreams(unproven, { timeoutMs: 2500, budgetMs: 20000, unprovenDrops: true });
console.log('unprovenDrops:true unproven →', dropFlag.length, 'kept (expect 0)');
const ipKeep = await filterDeadHlsStreams(ipclass, { timeoutMs: 2500, budgetMs: 20000, unprovenDrops: true });
console.log('unprovenDrops:true ip-class-403 →', ipKeep.length, 'kept (expect 1 — ip-class stays ambiguous)');
console.log('elapsed', Date.now() - t0, 'ms');
