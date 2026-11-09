#!/usr/bin/env node
// Task 508 debug — why does fixedHD fire on the 'DTS:X HD MA' single-token form?
import { compileBadgeConfig } from '../src/utils/badgeEngine.cjs';

const WRAPPER = `(?=[\\s\\S]*(?:^|[^A-Za-z0-9])(?:(?:4320|2160|1440|1080|720|576|480)[pi]?|[48]k|uhd|fhd)(?=$|[^A-Za-z0-9])|\\.(?:mkv|mp4|avi|m2ts|ts|wmv|mov|m4v|mpg|mpeg|webm|iso)(?=$|[^A-Za-z0-9])|(?:^|[^A-Za-z0-9])(?:blu(?:-?ray)?|remux|web[\\s._-]?dl|webrip|hdtv|web)(?=$|[^A-Za-z0-9]))`;
const SCAN = '[\\s\\S]*';
const DTSX = `(?:^|[^A-Za-z0-9])(?:dts(?:[-_: ]x|[.]x(?!26[45])|x(?!26[45])))(?=$|[^A-Za-z])`;
const HD = `(?:^|[^A-Za-z0-9])(?:dts[-_.: ]?x[\\s._-]{0,3}hd|dts[-_.: ]?hd|dtshd)(?=$|[^A-Za-z])`;
const NO_MA = `(?![\\s\\S]*(?:^|[^A-Za-z0-9])(?:dts[-_.: ]?(?:hd[-_.: ]?)?(?:ma|master[-_.: ]?audio)|dtshdma)(?=$|[^A-Za-z]))`;
const fixedHD = `(?i)^(?=.*${WRAPPER})${NO_MA}(?=${SCAN}${HD})(?=${SCAN}${DTSX})`;

const t = 'Movie.2024.2160p.UHD.BluRay.DTS:X HD MA.7.1.HEVC-GRP.mkv';
const innerNoMa = new RegExp(NO_MA.slice(3, -1), 'i');
console.log('NO_MA inner body matches MA text:', innerNoMa.test(t));
const m = innerNoMa.exec(t);
console.log('inner match:', m ? JSON.stringify(m[0].slice(0, 60)) : 'none');

const cfg = compileBadgeConfig({ groups: [{ id: 'g', name: 'T' }], filters: [{ name: 'X', pattern: fixedHD, groupId: 'g' }] }, 'dbg');
const re = cfg.filters[0].re;
console.log('fixedHD fires:', re.test(t));
// piecewise
console.log('HD piece:', new RegExp(`(?=${SCAN}${HD})`, 'i').test(t));
console.log('DTSX piece:', new RegExp(`(?=${SCAN}${DTSX})`, 'i').test(t));
console.log('WRAPPER piece:', new RegExp(WRAPPER, 'i').test(t));
