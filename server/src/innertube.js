import { Innertube, Platform, UniversalCache } from 'youtubei.js';
import { BotGuardClient } from 'bgutils-js/botguard';
import { WebPoMinter } from 'bgutils-js/webpo';
import { buildURL, getHeaders, USER_AGENT } from 'bgutils-js/utils';
import { JSDOM } from 'jsdom';

Platform.shim.eval = async (d) => new Function(d.output)();

let yt;
let minter;
let minterAt = 0;
const MINTER_TTL = 6 * 60 * 60 * 1000;

const UA = {
  TVHTML5_SIMPLY_EMBEDDED_PLAYER:
    'Mozilla/5.0 (PlayStation; PlayStation 4/12.00) AppleWebKit/605.1.15 (KHTML, like Gecko)',
  WEB_EMBEDDED_PLAYER:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  ANDROID_VR:
    'com.google.android.apps.youtube.vr.oculus/1.62.27 (Linux; U; Android 12; en_US; Quest 3; Build/SQ3A.220605.009.A1) gzip',
  IOS: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
  TV: 'Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version',
  MWEB:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  YTMUSIC:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

export async function session() {
  if (!yt) {
    yt = await Innertube.create({ cache: new UniversalCache(true), retrieve_player: true });
  }
  return yt;
}

async function getMinter() {
  if (minter && Date.now() - minterAt < MINTER_TTL) return minter;
  const y = await session();

  const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', {
    url: 'https://www.youtube.com',
    userAgent: USER_AGENT,
  });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    location: dom.window.location,
  });

  const ch = await y.getAttestationChallenge('ENGAGEMENT_TYPE_UNBOUND');
  if (!ch?.bg_challenge) throw new Error('no challenge');

  const js = await (
    await fetch(
      `https:${ch.bg_challenge.interpreter_url.private_do_not_access_or_else_trusted_resource_url_wrapped_value}`,
    )
  ).text();
  new Function(js)();

  const bg = await BotGuardClient.create({
    program: ch.bg_challenge.program,
    globalName: ch.bg_challenge.global_name,
    globalObject: globalThis,
  });

  const out = [];
  const res = await bg.snapshot({ webPoSignalOutput: out });
  const it = await fetch(buildURL('GenerateIT', true), {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify(['O43z0dpjhgX20SCx4KAo', res]),
  });
  const [integrityToken, estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken] =
    await it.json();

  minter = await WebPoMinter.create(
    { integrityToken, estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken },
    out,
  );
  minterAt = Date.now();
  return minter;
}

// Klien yang paling jarang disekat. TVHTML5 dulu; ANDROID_VR/IOS/MWEB sebagai ganti.
const CLIENTS = ['TVHTML5_SIMPLY_EMBEDDED_PLAYER', 'ANDROID_VR', 'IOS', 'MWEB'];

const cache = new Map();
const TTL = 30 * 60 * 1000;
const MAX = 500;

export function forget(id) {
  cache.delete(id);
  // Token yang dipakai hasilkan URL mati itu pun patut dibuang.
  minter = null;
  minterAt = 0;
}

function evict() {
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at > TTL) cache.delete(k);
  while (cache.size > MAX) cache.delete(cache.keys().next().value);
}

const isMp4 = (f) => `${f.mime_type ?? ''}`.includes('mp4');

export async function resolve(id) {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL) return hit;

  const y = await session();

  let pot = null;
  try {
    pot = await (await getMinter()).mintAsWebsafeString(id);
  } catch (e) {
    console.log('PO TOKEN GAGAL:', String(e));
  }

  const errs = [];
  for (const client of CLIENTS) {
    const tag = client;
    try {
      const info = await y.getBasicInfo(id, { client });
      const sd = info.streaming_data;
      if (!sd) throw new Error('no streaming_data');

      const audio = (sd.adaptive_formats ?? []).filter((f) => f.has_audio && !f.has_video);
      const fmt =
        audio.sort((a, b) => {
          const am = isMp4(a) ? 1 : 0;
          const bm = isMp4(b) ? 1 : 0;
          if (am !== bm) return bm - am;
          return (b.bitrate ?? 0) - (a.bitrate ?? 0);
        })[0] ?? (sd.formats ?? [])[0];
      if (!fmt) throw new Error('no format');

      let url = await fmt.decipher(y.session.player);
      if (pot) url += `&pot=${encodeURIComponent(pot)}`;

      const entry = { url, ua: UA[client] ?? USER_AGENT, at: Date.now() };
      cache.set(id, entry);
      evict();
      console.log('ok via', tag, fmt.mime_type);
      return entry;
    } catch (e) {
      errs.push(`${tag}: ${String(e)}`);
      console.log('client gagal:', tag, String(e));
    }
  }
  throw new Error(errs.join(' | '));
}

export async function warm() {
  try {
    await resolve('kJQP7kiw5Fk');
    console.log('warm ok');
  } catch (e) {
    console.log('warm gagal:', String(e));
  }
}

// Baca teks daripada string ATAU objek Text youtubei.js.
const asText = (v) => {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (typeof v.text === 'string') return v.text;
  if (Array.isArray(v.runs)) return v.runs.map((r) => r.text ?? '').join('');
  return '';
};

const mapItem = (v) => {
  const id = v.id ?? v.video_id ?? v.endpoint?.payload?.videoId;
  if (!id) return null;
  return {
    id,
    title: asText(v.title) || 'Untitled',
    artist:
      (v.artists ?? []).map((a) => asText(a.name ?? a)).filter(Boolean).join(', ') ||
      asText(v.author?.name) ||
      'Unknown artist',
    artwork: v.thumbnails?.[0]?.url ?? null,
    artworkLarge: v.thumbnails?.at(-1)?.url ?? null,
    durationSec: v.duration?.seconds ?? null,
  };
};

// Buang Shorts dan mix panjang.
const okLength = (s) =>
  s.durationSec == null || (s.durationSec >= 30 && s.durationSec <= 900);

// Channel Topic / tajuk Official = rakaman asli, bukan cover.
const score = (s) =>
  (/topic/i.test(s.artist) ? 3 : 0) + (/official/i.test(s.title) ? 1 : 0);

export async function search(q) {
  const y = await session();
  let out = [];

  try {
    const r = await y.music.search(q, { type: 'song' });
    out = (r.songs ?? []).map(mapItem).filter(Boolean);
  } catch (e) {
    console.log('music search gagal:', String(e));
  }

  if (out.length < 5) {
    try {
      const r = await y.search(q, { type: 'video' });
      out = [...out, ...(r.videos ?? []).map(mapItem).filter(Boolean)];
    } catch (e) {
      console.log('video search gagal:', String(e));
    }
  }

  return out
    .filter(okLength)
    .sort((a, b) => score(b) - score(a))
    .slice(0, 20);
}
