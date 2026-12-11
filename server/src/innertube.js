import { Innertube, Platform } from 'youtubei.js';

Platform.shim.eval = async (d) => new Function(d.output)();

// ANDROID_VR and IOS still hand out audio without a PO token.
const CLIENTS = ['ANDROID_VR', 'IOS', 'TVHTML5_SIMPLY_EMBEDDED_PLAYER', 'WEB'];
const UA_FALLBACK =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const TTL = 90 * 60 * 1000;
const cache = new Map();

let client = null;
let booting = null;

async function yt() {
  if (client) return client;
  if (!booting) {
    booting = Innertube.create({ retrieve_player: true, generate_session_locally: true })
      .then((c) => {
        client = c;
        return c;
      })
      .finally(() => {
        booting = null;
      });
  }
  return booting;
}

export function forget(id) {
  cache.delete(id);
}

export async function search(q) {
  const c = await yt();
  const res = await c.search(q, { type: 'video' });
  const items = (res.results ?? []).filter((i) => i.type === 'Video' && i.id);
  return items.slice(0, 30).map((i) => {
    const thumbs = i.thumbnails ?? [];
    return {
      id: i.id,
      title: i.title?.text ?? i.title ?? '',
      artist: i.author?.name ?? '',
      durationSec: i.duration?.seconds ?? null,
      artwork: thumbs[0]?.url ?? null,
      artworkLarge: thumbs[thumbs.length - 1]?.url ?? null,
    };
  });
}

export async function resolve(id) {
  const hit = cache.get(id);
  if (hit && hit.exp > Date.now()) return { url: hit.url, ua: hit.ua };

  const c = await yt();
  let last;

  for (const cl of CLIENTS) {
    try {
      const info = await c.getInfo(id, cl);
      const formats = (info.streaming_data?.adaptive_formats ?? []).filter(
        (f) => f.has_audio && !f.has_video
      );
      if (!formats.length) throw new Error('no audio');
      formats.sort((a, b) => b.bitrate - a.bitrate);
      let url;
      for (const f of formats.slice(0, 3)) {
        try {
          url = f.decipher ? await f.decipher(c.session.player) : f.url;
        } catch {
          url = f.url;
        }
        if (url) break;
      }
      if (!url) throw new Error('no url');
      const ua = c.session.context?.client?.userAgent ?? UA_FALLBACK;
      cache.set(id, { url, ua, exp: Date.now() + TTL });
      return { url, ua };
    } catch (e) {
      last = e;
    }
  }
  throw last ?? new Error('resolve failed');
}
