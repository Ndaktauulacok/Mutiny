import { Innertube } from 'youtubei.js';

const y = await Innertube.create();

for (const [label, fn] of [
  ['search tanpa pilihan', () => y.search('sinar')],
  ['search type video', () => y.search('sinar', { type: 'video' })],
  ['music.search tanpa pilihan', () => y.music.search('sinar')],
  ['music.search type song', () => y.music.search('sinar', { type: 'song' })],
]) {
  try {
    const r = await fn();
    console.log('OK  ', label, '→', (r.videos ?? r.songs ?? []).length, 'hasil');
  } catch (e) {
    console.log('GAGAL', label, '→', String(e).slice(0, 160));
  }
}