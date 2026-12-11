import { Innertube, Platform } from 'youtubei.js';

Platform.shim.eval = async (d) => new Function(d.output)();

// ANDROID_VR and IOS still hand out audio without a PO token.
const CLIENTS = ['IOS', 'ANDROID_VR', 'TVHTML5_SIMPLY_EMBEDDED_PLAYER', 'WEB'];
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

  const score = (i) => {
    const author = (i.author?.name ?? '').toLowerCase();
    const title = `${i.title?.text ?? ''}`.toLowerCase();
    const dur = i.duration?.seconds ?? 0;
    let s = 0;
    if (author.endsWith(' - topic')) s += 120;
    if (/official (audio|music video|video)/.test(title)) s += 40;
    if (/lyric/.test(title)) s -= 15;
    if (/(cover|karaoke|slowed|reverb|remix|8d|nightcore|sped up)/.test(title)) s -= 30;
    if (dur > 60 && dur < 480) s += 15;
    if (dur >= 900) s -= 35;
    return s;
  };

  return items
    .map((i) => ({ i, s: score(i) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 30)
    .map(({ i }) => {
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
  try {
    if (!c.session.player) await c.getPlayer?.();
  } catch (e) {
    console.log('player gagal:', String(e));
  }

  let last;

  for (const cl of CLIENTS) {
    try {
      let info;
      try {
        info = await c.getInfo(id, { client: cl });
      } catch {
        info = await c.getInfo(id, cl);
      }

      const formats = (info.streaming_data?.adaptive_formats ?? []).filter(
        (f) => f.has_audio && !f.has_video
      );
      if (!formats.length) throw new Error('no audio');
      formats.sort((a, b) => b.bitrate - a.bitrate);

      let url = formats.find((f) => !f.decipher && f.url)?.url ?? null;
      if (!url) {
        for (const f of formats.slice(0, 3)) {
          try {
            url = f.decipher ? await f.decipher(c.session.player) : f.url;
          } catch (e) {
            console.log('decipher gagal:', String(e));
            url = f.url;
          }
          if (url) break;
        }
      }
      if (!url) throw new Error('no url');

      const ua = c.session.context?.client?.userAgent ?? UA_FALLBACK;
      cache.set(id, { url, ua, exp: Date.now() + TTL });
      return { url, ua };
    } catch (e) {
      last = e;
      console.log('client', cl, 'gagal:', String(e));
    }
  }
  throw last ?? new Error('resolve failed');
}
