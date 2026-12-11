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

const JUNK =
  /(karaoke|instrumental|slowed|reverb|nightcore|sped ?up|8d|mashup|tiktok|1 ?hour|10 ?hour|loop|ringtone)/;

async function rawSearch(c, q) {
  const res = await c.search(q, { type: 'video' });
  const list = res.videos ?? res.results ?? [];
  return list.filter((i) => i.id && (i.type === 'Video' || i.type === 'CompactVideo'));
}

export async function search(q) {
  const c = await yt();

  // Dua carian serentak: satu biasa, satu bias ke arah audio rasmi.
  const [plain, official] = await Promise.all([
    rawSearch(c, q).catch(() => []),
    rawSearch(c, `${q} official audio`).catch(() => []),
  ]);

  const score = (i) => {
    const author = (i.author?.name ?? '').toLowerCase();
    const title = `${i.title?.text ?? ''}`.toLowerCase();
    const dur = i.duration?.seconds ?? 0;
    let s = 0;

    // Saluran "- Topic" ialah katalog album rasmi YouTube Music.
    if (author.endsWith(' - topic')) s += 200;
    if (/official (audio|music video|video)/.test(title)) s += 60;
    if (/\bofficial\b/.test(author)) s += 40;
    if (/lyric/.test(title)) s -= 20;
    if (JUNK.test(title) || JUNK.test(author)) s -= 60;
    if (dur >= 90 && dur <= 480) s += 10;
    if (dur >= 900) s -= 40;
    // Saluran artis sendiri biasanya muat naik "Artis - Tajuk".
    const artist = author.replace(/ - topic$/, '');
    if (artist && title.includes(artist)) s += 30;

    return s;
  };

  const seen = new Set();
  return [...official, ...plain]
    .filter((i) => {
      if (seen.has(i.id)) return false;
      seen.add(i.id);
      return true;
    })
    .map((i) => ({ i, s: score(i) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 30)
    .map(({ i }) => {
      const thumbs = i.thumbnails ?? [];
      return {
        id: i.id,
        title: i.title?.text ?? `${i.title ?? ''}`,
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
        (f) => f.hasAudio ?? (f.has_audio && !f.has_video)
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
