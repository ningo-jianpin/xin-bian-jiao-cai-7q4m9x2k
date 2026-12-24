'use strict';
const SHELL_CACHE = 'xinbian-shell-v8';
const BOOK_CACHE = 'xinbian-books-v1';
const SHELL = [
  './', 'index.html', 'app.js', 'books.json',
  'manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'brand-plaque.png', 'title-cangshuge.png',
  'lib/pdf.min.js', 'lib/pdf.worker.min.js', 'lib/page-flip.browser.js'
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll(SHELL);
    // 封面一起缓存, 书柜断网也完整
    try {
      const res = await fetch('books.json');
      const books = await res.json();
      await Promise.all(books.map(b => cache.add(b.cover).catch(() => {})));
    } catch (_) {}
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter(n => n !== SHELL_CACHE && n !== BOOK_CACHE)
      .map(n => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;

  // 教材文件: 缓存优先, 联网时顺手存一份
  if (url.pathname.includes('/books/')) {
    e.respondWith((async () => {
      const cache = await caches.open(BOOK_CACHE);
      const hit = await cache.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    })());
    return;
  }

  // 页面导航: 联网优先(更新立即生效), 断网用缓存
  if (e.request.mode === 'navigate') {
    e.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        const res = await fetch(e.request);
        if (res.ok) cache.put('index.html', res.clone());
        return res;
      } catch (_) {
        const idx = await cache.match('index.html');
        if (idx) return idx;
        throw new Error('offline');
      }
    })());
    return;
  }
  // 其他外壳与封面: 缓存优先, 后台更新
  e.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const hit = await cache.match(e.request, { ignoreSearch: true });
    const network = fetch(e.request).then(res => {
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    }).catch(() => null);
    if (hit) { e.waitUntil(network); return hit; }
    const res = await network;
    if (res) return res;
    if (e.request.mode === 'navigate') {
      const idx = await cache.match('index.html');
      if (idx) return idx;
    }
    throw new Error('offline');
  })());
});
