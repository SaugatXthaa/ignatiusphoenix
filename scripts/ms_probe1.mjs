import { got } from 'got-scraping';
const res = await got('https://multishows.top/', {
  headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'referer': 'https://google.com/' },
  https: { rejectUnauthorized: false },
  throwHttpErrors: false, followRedirect: true, timeout: { request: 25000 },
});
console.log('STATUS', res.statusCode);
console.log('BODY-HEAD', res.body.slice(0, 400).replace(/\n/g, ' '));
