import express from 'express';
import { Readable } from 'node:stream';
import { resolve, forget, search } from './innertube.js';

const app = express();
const KEY = process.env.MUTINY_KEY || '';

app.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'range,x-mutiny-key');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  if (KEY && req.get('x-mutiny-key') !== KEY) return res.status(401).json({ error: 'no' });
  next();
});

app.get('/health', (_q, r) => r.json({ ok: true }));

app.get('/search', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (!q) return res.json({ results: [] });
  try { res.json({ results: await search(q) }); }
  catch (e) { res.status(502).json({ error: String(e) }); }
});

app.get('/stream/:id', async (req, res) => {
  const id = req.params.id, range = req.get('range');
  for (let i = 0; i < 2; i++) {
    let e;
    try { e = await resolve(id); } catch { return res.status(502).json({ error: 'resolve' }); }
    let up;
    try {
      up = await fetch(e.url, { headers: { 'user-agent': e.ua, ...(range ? { range } : {}), referer: 'https://www.youtube.com/' } });
    } catch { forget(id); continue; }
    if (up.status === 403 || up.status === 410) { forget(id); if (i === 0) continue; return res.status(502).json({ error: '403' }); }
    res.status(up.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = up.headers.get(h); if (v) res.set(h, v);
    }
    if (!up.headers.get('accept-ranges')) res.set('accept-ranges', 'bytes');
    if (!up.body) return res.end();
    Readable.fromWeb(up.body).pipe(res);
    return;
  }
});

app.listen(process.env.PORT || 8080, () => console.log('up'));