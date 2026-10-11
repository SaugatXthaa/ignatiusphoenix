// Test: does gotScraping.stream expose final response (statusCode/headers/url)?
import http from 'http';
import { gotScraping } from 'got-scraping';

const srv = http.createServer((req, res) => {
  if (req.url === '/redir') { res.writeHead(302, { Location: '/final' }); res.end(); return; }
  res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'identity' });
  res.end('HELLO-BOUNDED-TEST-BODY');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

const s = gotScraping.stream(`${base}/redir`, { throwHttpErrors: false, headers: { 'user-agent': 'test' } });
const events = [];
s.on('response', (resp) => events.push({ hasResp: !!resp, status: resp?.statusCode, url: resp?.url, ct: resp?.headers?.['content-type'] }));
const chunks = [];
for await (const c of s) chunks.push(c);
console.log('events:', JSON.stringify(events));
console.log('stream.response?', !!s.response, s.response?.statusCode, s.response?.url);
console.log('body:', Buffer.concat(chunks).toString());
srv.close();
