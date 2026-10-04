// Task 173 — multishows.top JS challenge solver (wsidchk family)
// Strategy: the challenge page embeds a fixed-structure obfuscated script that
// builds a form (action=/z0f76...<sha1>) and submits it. We run the script in a
// Node vm sandbox with DOM stubs and capture the constructed form fields,
// then POST them ourselves. Rotation-proof: never parse the obfuscation.
import vm from 'node:vm';
import { got } from '../node_modules/got/dist/source/index.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function makeRecorder(tag) {
  const el = {
    _tag: tag,
    _children: [],
    style: {},
    id: '',
    name: '',
    value: '',
    type: '',
    action: '',
    method: '',
    submitted: false,
  };
  el.appendChild = (c) => { el._children.push(c); return c; };
  el.setAttribute = (k, v) => { el[k] = v; };
  el.submit = () => { el.submitted = true; };
  return el;
}

// Extract the challenge <script> body (the big obfuscated one)
function extractChallengeScript(html) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const challenge = scripts.find(s => s.includes('wsidchk') || s.length > 1000);
  if (!challenge) throw new Error('challenge script not found');
  return challenge;
}

export async function solveChallenge(baseUrl = 'https://multishows.top', log = console.log) {
  const res = await got(baseUrl, {
    headers: {
      'user-agent': UA,
      'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'accept-language': 'en-US,en;q=0.9',
    },
    throwHttpErrors: false,
    followRedirect: true,
    timeout: { request: 20000 },
  });
  const body = res.body;
  if (!body.includes('wsidchk') && !/One moment, please/.test(body)) {
    log('[solver] no challenge on first GET');
    return { cookie: '', html: body, url: res.url };
  }
  log('[solver] challenge page detected, solving via sandbox...');
  const script = extractChallengeScript(body);

  // Sandbox with DOM stubs
  const created = [];
  const byId = {};
  const sandbox = {};
  const doc = {
    documentElement: makeRecorder('html'),
    body: makeRecorder('body'),
    getElementById: (id) => {
      if (!byId[id]) byId[id] = makeRecorder('div#' + id);
      return byId[id];
    },
    createElement: (tag) => {
      const el = makeRecorder(tag);
      created.push(el);
      return el;
    },
    addEventListener: (_evt, fn) => { try { fn && fn(); } catch (e) { log('[solver] DOMContentLoaded fn error: ' + e.message); } },
    attachEvent: (_evt, fn) => { try { fn && fn(); } catch (e) { log('[solver] onreadystatechange fn error: ' + e.message); } },
    readyState: 'complete',
    cookie: '',
  };
  sandbox.document = doc;
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.setTimeout = (fn) => { try { fn(); } catch (e) { /* swallow self-defense */ } return 0; };
  sandbox.clearTimeout = () => {};
  sandbox.XMLHttpRequest = class { open() {} send() {} setRequestHeader() {} };
  sandbox.navigator = {
    userAgent: UA,
    appVersion: '5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    languages: ['en-US', 'en'],
    language: 'en-US',
    plugins: { length: 0 },
    mimeTypes: { length: 0 },
    webdriver: false,
  };
  sandbox.location = { href: baseUrl, reload() {} };
  sandbox.URLSearchParams = URLSearchParams;
  sandbox.Object = Object;
  sandbox.String = String;
  sandbox.Number = Number;
  sandbox.Array = Array;
  sandbox.Math = Math;
  sandbox.RegExp = RegExp;
  sandbox.Error = Error;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(script, ctx, { timeout: 5000 });

  // find the form among created elements
  const form = created.find(e => e._tag === 'form' && e.submitted);
  if (!form) throw new Error('no submitted form captured; created=' + created.length);
  const fields = {};
  for (const c of form._children) {
    if (c.name) fields[c.name] = String(c.value);
  }
  const action = new URL(form.action, baseUrl).toString();
  log('[solver] form action=' + action + ' method=' + form.method + ' fields=' + JSON.stringify(Object.keys(fields)));

  const isGet = form.method && form.method.toUpperCase() === 'GET';
  const postUrl = isGet ? action + '?' + new URLSearchParams(fields).toString() : action;
  log('[solver] requesting ' + (isGet ? 'GET' : 'POST') + ' ' + postUrl.split('?')[0] + ' ...');
  const post = await got(postUrl, {
    method: isGet ? 'GET' : 'POST',
    form: isGet ? undefined : fields,
    headers: {
      'user-agent': UA,
      'referer': baseUrl,
      'origin': new URL(baseUrl).origin,
      'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'en-US,en;q=0.9',
    },
    throwHttpErrors: false,
    followRedirect: false,
    timeout: { request: 20000 },
  });
  log('[solver] POST -> ' + post.statusCode + ' set-cookie=' + JSON.stringify(post.headers['set-cookie'] || []));
  const cookies = [];
  for (const c of (post.headers['set-cookie'] || [])) cookies.push(c.split(';')[0]);
  // Some solutions also need cookies from the original GET (none seen)
  return { cookie: cookies.join('; '), fields, action, postStatus: post.statusCode, postBody: post.body, html: null };
}

// CLI: solve and print clearance cookie + a snippet of the post body
if (import.meta.url === `file://${process.argv[1]}`) {
  solveChallenge().then(r => {
    console.log('CLEARANCE_COOKIE:', r.cookie);
    console.log('postStatus:', r.postStatus);
    const pb = (r.postBody || '').slice(0, 600);
    console.log('postBody snippet:', pb);
  }).catch(e => { console.error('SOLVE FAILED:', e.message); process.exit(1); });
}
