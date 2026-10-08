// Task 221: diagnose AnimeLover's AniList search failure
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const query = `
    query ($search: String) {
      Page(perPage: 8) {
        media(search: $search, type: ANIME, format_in: [TV, TV_SHORT, ONA, OVA]) {
          id format episodes title { romaji english native }
        }
      }
    }`;

for (const search of ['Frieren: Beyond Journey\'s End', 'Sousou no Frieren', 'JUJUTSU KAISEN', 'One Piece']) {
  try {
    const { gotScraping } = await import('got-scraping');
    const r = await gotScraping({
      url: 'https://graphql.anilist.co',
      method: 'POST',
      json: { query, variables: { search } },
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      throwHttpErrors: false,
      timeout: { request: 15000 },
    });
    console.log(`[${search}] status:`, r.statusCode);
    if (r.statusCode === 200) {
      const media = JSON.parse(String(r.body))?.data?.Page?.media || [];
      console.log('  results:', media.length, '→', media.slice(0, 3).map(m => `${m.id}(${m.format}) ${m.title.romaji}`).join(' | '));
      const hit = media.find((m) => m.format === 'TV') || media[0];
      console.log('  hit:', hit?.id || 'NONE');
    } else {
      console.log('  body:', String(r.body).slice(0, 200));
    }
  } catch (e) { console.log(`[${search}] ERR`, e.message.slice(0, 100)); }
}
