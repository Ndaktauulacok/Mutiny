import { Innertube, Platform, UniversalCache } from 'youtubei.js';
import { BotGuardClient } from 'bgutils-js/botguard';
import { WebPoMinter } from 'bgutils-js/webpo';
import { buildURL, getHeaders, USER_AGENT } from 'bgutils-js/utils';
import { JSDOM } from 'jsdom';

Platform.shim.eval = async (d) => new Function(d.output)();

let yt, minter, minterAt = 0;
const TTL_M = 6 * 60 * 60 * 1000;

export async function session() {
  if (!yt) yt = await Innertube.create({ cache: new UniversalCache(true), retrieve_player: true });
  return yt;
}

async function getMinter() {
  if (minter && Date.now() - minterAt < TTL_M) return minter;
  const y = await session();
  const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', { url: 'https://www.youtube.com', userAgent: USER_AGENT });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, location: dom.window.location });
  const ch = await y.getAttestationChallenge('ENGAGEMENT_TYPE_UNBOUND');
  if (!ch?.bg_challenge) throw new Error('no challenge');
  const js = await (await fetch(`https:${ch.bg_challenge.interpreter_url.private_do_not_access_or_else_trusted_resource_url_wrapped_value}`)).text();
  new Function(js)();
  const bg = await BotGuardClient.create({ program: ch.bg_challenge.program, globalName: ch.bg_challenge.global_name, globalObject: globalThis });
  const out = [];
  const res = await bg.snapshot({ webPoSignalOutput: out });
  const it = await fetch(buildURL('GenerateIT', true), { method: 'POST', headers: getHeaders(), body: JSON.stringify(['O43z0dpjhgX20SCx4KAo', res]) });
  const [integrityToken, estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken] = await it.json();
  minter = await WebPoMinter.create({ integrityToken, estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken }, out);
  minterAt = Date.now();
  return minter;
}

const CLIENTS = ['YTMUSIC', 'ANDROID_VR', 'TV', 'IOS'];
const cache = new Map();
const TTL = 4 * 60 * 60 * 1000;

export function forget(id) { cache.delete(id); }

export async function resolve(id) {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL) return hit;
  const y = await session();
  let pot = null;
  try { pot = await (await getMinter()).mintAsWebsafeString(id); } catch (_) {}
  let err;
  for (const client of CLIENTS) {
    try {
      const info = await y.getBasicInfo(id, { client });
      const sd = info.streaming_data;
      if (!sd) throw new Error('no data');
      const audio = (sd.adaptive_formats ?? []).filter((f) => f.has_audio && !f.has_video);
      const fmt = audio.sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0] ?? (sd.formats ?? [])[0];
      if (!fmt) throw new Error('no format');
      let url = await fmt.decipher(y.session.player);
      if (pot) url += `&pot=${encodeURIComponent(pot)}`;
      const e = { url, ua: USER_AGENT, at: Date.now() };
      cache.set(id, e);
      return e;
    } catch (e) { err = e; }
  }
  throw err ?? new Error('fail');
}

export async function search(q) {
  const y = await session();
  try {
    const r = await y.music.search(q, { type: 'song' });
    const s = (r.songs ?? []).slice(0, 20).map((v) => ({
      id: v.id, title: v.title,
      artist: (v.artists ?? []).map((a) => a.name).join(', ') || 'Unknown',
      artwork: v.thumbnails?.[0]?.url ?? null,
      artworkLarge: v.thumbnails?.at(-1)?.url ?? null,
      durationSec: v.duration?.seconds ?? null,
    }));
    if (s.length) return s;
  } catch (_) {}
  const r = await y.search(q, { type: 'video' });
  return (r.videos ?? []).slice(0, 20).map((v) => ({
    id: v.id, title: v.title?.toString() ?? 'Untitled',
    artist: v.author?.name ?? 'Unknown',
    artwork: v.thumbnails?.[0]?.url ?? null,
    artworkLarge: v.thumbnails?.at(-1)?.url ?? null,
    durationSec: v.duration?.seconds ?? null,
  }));
}