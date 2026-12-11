import express from 'express';
import rateLimit from 'express-rate-limit';
import { Readable } from 'node:stream';
import { resolve, forget, search, warm, musicSession } from './innertube.js';

const app = express();
const KEY = process.env.MUTINY_KEY || '';

process.on('unhandledRejection', (e) => console.log('unhandled:', String(e)));

app.set('trust proxy', 1);
app.use(rateLimit({ windowMs: 60_000, limit: 300 }));

// Terbuka, tiada key. Cron guna ini untuk bangunkan server.
app.get('/health', (_q, r) => {
  r.json({ ok: true });
  warm().catch(() => {});
});

app.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'range,x-mutiny-key');
  res.set('Access-Control-Expose-Headers', 'content-length,content-range,accept-ranges');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  const given = req.get('x-mutiny-key') ?? req.query.key;
  if (KEY && given !== KEY) return res.status(401).json({ error: 'no' });
  next();
});

app.get('/search', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (!q) return res.json({ results: [] });
  try {
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ results: await search(q) });
  } catch (e) {
    res.status(502).json({ error: String(e) });
  }
});
app.get('/debug-search', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (!q) return res.json({ error: 'no q' });
  try {
    const m = await musicSession();
    const r = await m.music.search(q, { type: 'song' });
    const songs = (r.songs ?? []).slice(0, 5).map((v) => ({
      id: v.id,
      title: String(v.title ?? ''),
      artist: (v.artists ?? []).map((a) => String(a.name ?? '')).join(', '),
    }));
    res.json({ ok: true, count: (r.songs ?? []).length, songs });
  } catch (e) {
    res.json({ ok: false, error: String(e) });
  }
});
app.get('/debug/:id', async (req, res) => {
  try {
    const e = await resolve(req.params.id);
    res.json({ ok: true, ua: e.ua, head: e.url.slice(0, 120) });
  } catch (err) {
    res.json({ ok: false, error: String(err) });
  }
});

app.get('/stream/:id', async (req, res) => {
  const id = req.params.id;
  const range = req.get('range');

  for (let i = 0; i < 3; i++) {
    let e;
    try {
      e = await resolve(id);
    } catch (err) {
      forget(id);
      if (i < 2) continue;
      return res.status(502).json({ error: 'resolve: ' + String(err) });
    }

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), i === 0 ? 15_000 : 30_000);
    let up;
    try {
      up = await fetch(e.url, {
        headers: {
          'user-agent': e.ua,
          referer: 'https://www.youtube.com/',
          ...(range ? { range } : {}),
        },
        signal: ac.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      console.log('fetch gagal:', String(err));
      forget(id);
      continue;
    }
    clearTimeout(timer);

    if (up.status === 403 || up.status === 410) {
      forget(id);
      continue;
    }

    res.on('close', () => {
      if (!res.writableEnded) ac.abort();
    });

    res.status(up.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = up.headers.get(h);
      if (v) res.set(h, v);
    }
    if (!up.headers.get('accept-ranges')) res.set('accept-ranges', 'bytes');
    res.set('Cache-Control', 'public, max-age=3600');
    if (!up.body) return res.end();
    Readable.fromWeb(up.body).pipe(res);
    return;
  }
  if (!res.writableEnded) res.status(502).json({ error: 'upstream' });
});

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
  console.log('up on ' + PORT);
  warm().catch((e) => console.log('warm gagal:', String(e)));
  setInterval(() => warm().catch(() => {}), 10 * 60 * 1000);
});
