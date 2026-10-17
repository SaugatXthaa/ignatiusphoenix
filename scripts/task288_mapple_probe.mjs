// Task 288 — probe mapple.fun with the uploaded Mapple.js protocol (evidence first)
// Steps: home → request-token → playback-init (+PoW if required) → encrypt →
// stream-encrypted → stream_url → master playlist parse (RESOLUTION + SUBTITLES).
// Also checks: does the stream play WITHOUT headers (direct) or is it Referer-gated?

const BASE_URL = "https://mapple.fun";
const DSKTP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36";
const MBILE_UA = "Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36";

function buildApiHeaders(referer, isJson, cookie) {
  const headers = { "User-Agent": MBILE_UA, Accept: "*/*", Origin: BASE_URL, Referer: referer };
  if (isJson) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  return headers;
}
function buildPlaybackHeaders() {
  return { Referer: `${BASE_URL}/`, Origin: BASE_URL, "User-Agent": DSKTP_UA };
}
function createCookieJar() {
  const cookies = {};
  return {
    update(response) {
      let rawCookies = [];
      try {
        if (response && response.headers && typeof response.headers.getSetCookie === "function") {
          rawCookies = response.headers.getSetCookie() || [];
        } else if (response && response.headers) {
          const header = response.headers.get("set-cookie");
          if (header) rawCookies = [header];
        }
      } catch { }
      rawCookies.forEach(function (cookie) {
        const pair = cookie.split(";")[0].split("=");
        if (pair.length >= 2) cookies[pair[0].trim()] = pair.slice(1).join("=").trim();
      });
    },
    serialize() { return Object.keys(cookies).map(n => `${n}=${cookies[n]}`).join("; "); }
  };
}

async function probe(tmdbId, mediaType, season, episode, label) {
  const tvSlug = mediaType === "tv" ? `${Number(season)}-${Number(episode)}` : "";
  const referer = mediaType === "tv"
    ? `${BASE_URL}/tv/${tmdbId}/${Number(season)}/${Number(episode)}`
    : `${BASE_URL}/movie/${tmdbId}`;
  console.log(`\n===== ${label}: ${mediaType} ${tmdbId} ${tvSlug} =====`);
  const jar = createCookieJar();
  const t0 = Date.now();
  const t = (m) => console.log(`  [+${Date.now() - t0}ms] ${m}`);

  const home = await fetch(`${BASE_URL}/`, { headers: { "User-Agent": MBILE_UA, Accept: "text/html" } });
  jar.update(home);
  await home.text();
  t(`home ${home.status}`);

  const tokenRes = await fetch(`${BASE_URL}/api/request-token`, {
    method: "POST", headers: buildApiHeaders(referer, true, jar.serialize()), body: ""
  });
  jar.update(tokenRes);
  t(`request-token ${tokenRes.status}`);
  const tokenData = await tokenRes.json().catch(() => null);
  console.log("  tokenData:", JSON.stringify(tokenData).slice(0, 200));
  const requestToken = tokenData && tokenData.token;
  if (!requestToken) { console.log("  NO REQUEST TOKEN — abort"); return; }

  const payload = { mediaId: Number(tmdbId), mediaType, tv_slug: tvSlug, requestToken };
  const initPlayback = async (body) => {
    const r = await fetch(`${BASE_URL}/api/playback-init`, {
      method: "POST", headers: buildApiHeaders(referer, true, jar.serialize()), body: JSON.stringify(body)
    });
    jar.update(r);
    return r.json();
  };
  let result = await initPlayback(payload);
  t(`playback-init: ${JSON.stringify(result).slice(0, 300)}`);
  if (result && result.requiresPow && result.pow) {
    console.log(`  PoW REQUIRED: challenge=${result.pow.challenge} difficulty=${result.pow.difficulty}`);
    // Delegate to the repo's PoW (mapple.cjs) once it exists; for the probe just report.
    console.log("  (probe stops here for PoW flow — will implement in source port)");
    return;
  }
  if (!result || !result.token) { console.log("  NO PLAYBACK TOKEN — abort"); return; }

  // 4 servers: Zeus(mapple) Prometheus(s10) Persephone(s12) Poseidon(s25)
  for (const server of [{ name: "Zeus", source: "mapple" }, { name: "Prometheus", source: "s10" }, { name: "Persephone", source: "s12" }, { name: "Poseidon", source: "s25" }]) {
    try {
      const encRes = await fetch(`${BASE_URL}/api/encrypt`, {
        method: "POST", headers: buildApiHeaders(referer, true, jar.serialize()),
        body: JSON.stringify({
          data: { mediaId: Number(tmdbId), mediaType, tv_slug: tvSlug, source: server.source },
          endpoint: "stream-encrypted",
          requestToken
        })
      });
      if (!encRes.ok) { t(`${server.name} encrypt ${encRes.status}`); continue; }
      const encrypted = await encRes.json();
      if (!encrypted || !encrypted.url) { t(`${server.name} no encrypted.url: ${JSON.stringify(encrypted).slice(0, 150)}`); continue; }
      const streamEndpoint = `${BASE_URL}${encrypted.url}&requestToken=${encodeURIComponent(requestToken)}&token=${encodeURIComponent(result.token)}`;
      const streamRes = await fetch(streamEndpoint, { headers: buildApiHeaders(referer, false, jar.serialize()) });
      if (!streamRes.ok) { t(`${server.name} stream ${streamRes.status}`); continue; }
      const streamData = await streamRes.json();
      t(`${server.name} streamData: ${JSON.stringify(streamData).slice(0, 600)}`);
      const streamUrl = streamData && streamData.success && streamData.data && streamData.data.stream_url;
      if (!streamUrl) continue;
      // Probe master playlist with playback headers
      const pl = await fetch(streamUrl, { headers: buildPlaybackHeaders() });
      const body = await pl.text();
      const resolutions = [...body.matchAll(/RESOLUTION=(\d+)x(\d+)/g)].map(m => `${m[1]}x${m[2]}`);
      const subTracks = [...body.matchAll(/TYPE=SUBTITLES[^\n]*/g)].map(m => m[0].slice(0, 160));
      const audioTracks = [...body.matchAll(/TYPE=AUDIO[^\n]*/g)].map(m => m[0].slice(0, 160));
      console.log(`  ${server.name} master ${pl.status}: ${body.slice(0, 80).replace(/\n/g, '|')}…`);
      console.log(`  ${server.name} resolutions: ${resolutions.join(', ') || '(none — flat media playlist?)'}`);
      if (subTracks.length) console.log(`  ${server.name} SUBTITLES: ${subTracks.join(' || ')}`);
      if (audioTracks.length) console.log(`  ${server.name} AUDIO: ${audioTracks.join(' || ')}`);

      // Headerless probe (would the CDN serve without Referer/Origin/UA?)
      const hless = await fetch(streamUrl, { headers: { "User-Agent": DSKTP_UA } });
      console.log(`  ${server.name} headerless master: ${hless.status}`);
      const bare = await fetch(streamUrl);
      console.log(`  ${server.name} bare (no headers at all): ${bare.status}`);

      // First variant child: check segment host + fetch one segment byte-range
      const firstVariant = body.split("\n").map(s => s.trim()).find(l => l && !l.startsWith("#"));
      if (firstVariant) {
        const vUrl = firstVariant.startsWith("http") ? firstVariant : new URL(firstVariant, streamUrl).href;
        const vRes = await fetch(vUrl, { headers: buildPlaybackHeaders() });
        const vBody = await vRes.text();
        const segLine = vBody.split("\n").map(s => s.trim()).find(l => l && !l.startsWith("#"));
        console.log(`  ${server.name} variant ${vRes.status} url=${vUrl.slice(0, 110)}`);
        console.log(`  ${server.name} first segment: ${segLine ? segLine.slice(0, 140) : '(none)'}`);
        if (segLine) {
          const segUrl = segLine.startsWith("http") ? segLine : new URL(segLine, vUrl).href;
          const segRes = await fetch(segUrl, { headers: { ...buildPlaybackHeaders(), Range: "bytes=0-188" } });
          const buf = Buffer.from(await segRes.arrayBuffer());
          console.log(`  ${server.name} segment ${segRes.status}: magic=0x${buf[0]?.toString(16)}${buf[1]?.toString(16)}${buf[2]?.toString(16)}${buf[3]?.toString(16)} len=${buf.length}`);
          const shless = await fetch(segUrl, { headers: { Range: "bytes=0-188" } });
          console.log(`  ${server.name} segment headerless: ${shless.status}`);
        }
      }
    } catch (e) {
      t(`${server.name} ERR: ${e.message}`);
    }
  }
}

const [,, movieId, tvId, season, episode] = process.argv;
// Inception (27205) + a popular anime TV (Frieren tmdb 209867 / One Piece 37854)
await probe(movieId || "27205", "movie", null, null, "MOVIE");
await probe(tvId || "209867", "tv", season || "1", episode || "1", "TV/ANIME");
console.log("\nDONE");
