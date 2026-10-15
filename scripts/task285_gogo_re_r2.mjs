// Round 2: where do episode URLs live on the new WP template?
import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const series = await gotScraping({
  url: 'https://gogoanime.by/series/sousou-no-frieren-2nd-season-eng/',
  headers: { 'user-agent': UA }, responseType: 'text', timeout: { request: 25000 },
});
const h = series.body;
console.log('series status:', series.statusCode, 'bytes:', h.length);

// 1. all hrefs containing 'frieren' or 'episode'
const fri = [...new Set([...h.matchAll(/href="([^"]*(?:frieren|sousou)[^"]*)"/gi)].map(m => m[1]))];
console.log('\n[A] frieren hrefs:', fri.length);
fri.slice(0, 12).forEach(x => console.log('  ', x.slice(0, 130)));

// 2. episode-list containers / shortcodes
const epContainers = [...h.matchAll(/class="([^"]*(?:ep|listing|list-episode)[^"]*)"/gi)].map(m => m[1]);
console.log('\n[B] ep-ish classes:', [...new Set(epContainers)].slice(0, 12));

// 3. ajax endpoints
const ajax = [...new Set([...h.matchAll(/(admin-ajax\.php[^"'\s]*|wp-json\/[^"'\s]+)/g)].map(m => m[1]))];
console.log('\n[C] ajax/wp-json endpoints:', ajax.slice(0, 10));

// 4. player markup
const playerZone = h.match(/<div[^>]*(?:id|class)="[^"]*(?:play|player|video)[^"]*"[^>]*>/gi) || [];
console.log('\n[D] player zones:', playerZone.slice(0, 6));
const iframes = [...h.matchAll(/<iframe[^>]+>/g)].map(m => m[0]);
console.log('\n[E] iframes:', iframes.length, iframes.slice(0, 3).map(x => x.slice(0, 150)));

// 5. data-* attributes with ids that could feed an ajax episode loader
const dataAttrs = [...new Set([...h.matchAll(/data-([a-z-]+)=/g)].map(m => m[1]))];
console.log('\n[F] data-* attr names:', dataAttrs.join(', '));

// 6. scripts referencing episode loading
const scriptSrcs = [...new Set([...h.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]))];
console.log('\n[G] script srcs:', scriptSrcs.filter(s => /drama|gogo|theme|episode|player/i.test(s)).slice(0, 8));

// 7. inline hints: movieId / postID / series id numbers
const ids = [...new Set([...h.matchAll(/(?:data-post-id|data-id|data-movie-id|post_id)["'\s:=]+(\d+)/gi)].map(m => m[1]))];
console.log('\n[H] numeric ids:', ids.slice(0, 10));

// 8. any JSON blob with episode data
const jsonEps = h.match(/\{[^{}]*"episode"[^{}]*\}/g) || [];
console.log('\n[I] episode JSON blobs:', jsonEps.length, jsonEps.slice(0, 2).map(x => x.slice(0, 200)));
