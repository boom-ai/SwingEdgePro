// Market snapshot loader: checks a tiny meta.json first and only downloads the compressed snapshot (~14 MB instead of ~55 MB) when it changed.
// The decompressed copy is kept in the Cache API, so reopening the app the same day costs almost nothing. Falls back to the copy bundled in the APK.
const REMOTE = 'https://github.com/boom-ai/swingedgepro/releases/download/data/', KEY = 'https://swingedge.local/snapshot';
const getJSON = async (u) => { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); };
async function gunzipText(res) {
  const buf = new Uint8Array(await res.arrayBuffer()); if (!(buf[0] === 0x1f && buf[1] === 0x8b)) return new TextDecoder().decode(buf); // already plain
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
export async function loadSnapshot() {
  let cache = null; try { cache = await caches.open('sep-data'); } catch { /* no Cache API */ }
  let meta = null; try { meta = await getJSON(REMOTE + 'meta.json?t=' + Date.now()); } catch { /* offline */ }
  const cached = cache ? await cache.match(KEY) : null;
  if (cached && (!meta || cached.headers.get('x-asof') === String(meta.asOf))) return (await cached.json()).stocks;
  if (meta) {
    try { const r = await fetch(REMOTE + 'snapshot.json.gz', { cache: 'no-store' }); if (r.ok) { const txt = await gunzipText(r), j = JSON.parse(txt); if (cache) await cache.put(KEY, new Response(txt, { headers: { 'content-type': 'application/json', 'x-asof': String(meta.asOf) } })); return j.stocks; } } catch { /* fall through */ }
    try { const j = await getJSON(REMOTE + 'snapshot.json'); if (cache) await cache.put(KEY, new Response(JSON.stringify(j), { headers: { 'content-type': 'application/json', 'x-asof': String(meta.asOf) } })); return j.stocks; } catch { /* fall through */ }
  }
  if (cached) return (await cached.json()).stocks;
  return (await getJSON('data/snapshot.json')).stocks; // bundled in the APK
}
