// Final coverage probes: anime series, kdrama, cdrama + anime episode structure
import { execFileSync } from 'child_process';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

function get(url) {
  return execFileSync('curl', ['-sL', '-m', '25', '--compressed', '-H', `User-Agent: ${SHORT_UA}`, url], { encoding: 'utf8', timeout: 35000 });
}

const queries = ['naruto', 'one piece', 'crash landing on you', 'goblin', 'vincenzo', 'eternal love', 'tvxq', 'pokemon'];
for (const q of queries) {
  try {
    const r = get(`https://movielinkbd.net/wp-json/wp/v2/posts?search=${encodeURIComponent(q)}&per_page=6&_fields=id,title,link`);
    const d = JSON.parse(r);
    console.log(`"${q}": ${d.length} results`);
    for (const p of d.slice(0, 4)) console.log(`   ${p.title.rendered.slice(0, 60)}`);
  } catch (e) { console.log(`"${q}": FAIL`); }
}

// Anime SERIES structure check: naruto post
const narutoSearch = JSON.parse(get('https://movielinkbd.net/wp-json/wp/v2/posts?search=naruto&per_page=3&_fields=id,title,link'));
if (narutoSearch.length) {
  const url = narutoSearch[0].link;
  const html = get(url);
  const seasons = [...html.matchAll(/yv-season-header">\s*<span>([^<]+)</g)].map(m => m[1]);
  const eps = [...html.matchAll(/yv-ep-title">([^<]+)/g)].map(m => m[1]);
  const langs = [...new Set([...html.matchAll(/yv-ep-lang">([^<]+)/g)].map(m => m[1]))];
  console.log(`\n=== ${url} ===`);
  console.log('seasons:', seasons, 'epRows:', eps.length, 'langs:', langs);
  console.log('sample eps:', eps.slice(0, 6));
}
