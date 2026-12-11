import { Innertube, Platform } from 'youtubei.js';

Platform.shim.eval = async (d) => new Function(d.output)();

// ANDROID_VR and IOS still hand out audio without a PO token.
const CLIENTS = ['ANDROID_VR', 'IOS', 'TVHTML5_SIMPLY_EMBEDDED_PLAYER'];
const UA_FALLBACK =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const TTL = 90 * 60 * 1000;
const cache = new Map();

// Penapis "Songs" pada carian YouTube Music: hanya trek album rasmi.
const SONGS = 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D';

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

// ---------------------------------------------------------------- search

function collect(node, out) {
  if (!node || typeof node !== 'object') return;
  if (node.musicResponsiveListItemRenderer) out.push(node.musicResponsiveListItemRenderer);
  for (const k in node) collect(node[k], out);
}

function toSeconds(text) {
  const t = String(text).trim();
  if (!t) return null;
  const parts = t.split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return null;
  return parts.reduce((a, b) => a * 60 + b, 0);
}

const DURATION = /^\d{1,2}:\d{2}(:\d{2})?$/;

function parseMusicItem(r) {
  try {
    const cols = r.flexColumns ?? [];

    const title = (cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [])
      .map((x) => x.text)
      .join('')
      .trim();
    if (!title) return null;

    // Lajur kedua bercampur: artis • album • durasi.
    // Hanya pautan saluran (browseId bermula "UC") ialah artis.
    const sub = cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
    const artists = [];
    let durationSec = null;

    for (const run of sub) {
      const t = (run.text ?? '').trim();
      if (!t || t === '•') continue;
      if (DURATION.test(t)) {
        durationSec = toSeconds(t);
        continue;
      }
      const browseId = run.navigationEndpoint?.browseEndpoint?.browseId ?? '';
      if (browseId.startsWith('UC')) artists.push(t);
    }
    if (!artists.length) {
      const first = (sub[0]?.text ?? '').trim();
      if (first) artists.push(first);
    }
    if (durationSec == null) {
      durationSec = toSeconds(
        r.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs?.[0]?.text ?? ''
      );
    }

    const id =
      r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
        ?.playNavigationEndpoint?.watchEndpoint?.videoId ?? r.playlistItemData?.videoId;
    if (!id) return null;

    const thumbs = r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ?? [];
    return {
      id,
      title,
      artist: artists.join(', '),
      durationSec,
      artwork: thumbs[0]?.url ?? null,
      artworkLarge: thumbs[thumbs.length - 1]?.url ?? null,
    };
  } catch {
    return null;
  }
}

async function musicSearch(c, q) {
  const res = await c.actions.execute('/search', {
    query: q,
    params: SONGS,
    client: 'YTMUSIC',
  });
  const items = [];
  collect(res?.data ?? res, items);
  return items.map(parseMusicItem).filter(Boolean).slice(0, 30);
}

// ---------------------------------------------------------- fallback

const JUNK =
  /(karaoke|instrumental|slowed|reverb|nightcore|hardtekk|phonk|sped ?up|speed ?up|8d|mashup|tiktok|1 ?hour|10 ?hour|loop|ringtone)/;

async function videoSearch(c, q) {
  const res = await c.search(q, { type: 'video' });
  const list = res.videos ?? res.results ?? [];
  return list
    .filter((i) => i.id && (i.type === 'Video' || i.type === 'CompactVideo'))
    .map((i) => ({
      id: i.id,
      title: i.title?.text ?? `${i.title ?? ''}`,
      artist: i.author?.name ?? '',
      durationSec: i.duration?.seconds ?? null,
      artwork: i.thumbnails?.[0]?.url ?? null,
      artworkLarge: i.thumbnails?.[i.thumbnails.length - 1]?.url ?? null,
    }));
}

export async function search(q) {
  const c = await yt();

  let items = [];
  try {
    items = await musicSearch(c, q);
  } catch (e) {
    console.log('music search gagal:', String(e));
  }

  // Katalog rasmi tak cukup? Tambah carian video sebagai sandaran.
  if (items.length < 3) {
    try {
      items = items.concat(await videoSearch(c, `${q} official audio`));
    } catch (e) {
      console.log('video search gagal:', String(e));
    }
  }

  const seen = new Set();
  const score = (i) => {
    const title = (i.title ?? '').toLowerCase();
    let s = 0;
    if (JUNK.test(title)) s -= 60;
    if (/lyric/.test(title)) s -= 20;
    if (i.durationSec && i.durationSec >= 90 && i.durationSec <= 480) s += 10;
    if (i.durationSec && i.durationSec >= 900) s -= 40;
    return s;
  };

  return items
    .filter((i) => {
      if (seen.has(i.id)) return false;
      seen.add(i.id);
      return true;
    })
    .map((i) => ({ i, s: score(i) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 30)
    .map(({ i }) => i);
}

// ---------------------------------------------------------------- stream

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
      if (cache.size > 300) {
        const oldest = [...cache.entries()].sort((a, b) => a[1].exp - b[1].exp)[0];
        if (oldest) cache.delete(oldest[0]);
      }
      cache.set(id, { url, ua, exp: Date.now() + TTL });
      return { url, ua };
    } catch (e) {
      last = e;
      console.log('client', cl, 'gagal:', String(e));
    }
  }
  throw last ?? new Error('resolve failed');
}
export async function warm() {
  const c = await yt();
  try {
    if (!c.session.player) await c.getPlayer?.();
  } catch (e) {
    console.log('warm player gagal:', String(e));
  }
  console.log('innertube sedia');
}
