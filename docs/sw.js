const CACHE = 'mikkelsensklan-shell-v18';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'calendar-utils.js', 'projects.js', 'projects-utils.js', 'supabase-config.js',
    'community.js', 'community-utils.js', 'doodles-events.js', 'manifest.webmanifest', 'icons/logo.svg'];

self.addEventListener('install', event => {
    event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
    event.waitUntil(caches.keys()
        .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
        .then(() => self.clients.claim()));
});

// Network first so updates appear immediately; the cache is only an offline fallback.
// Cross-origin requests (Supabase, CDN) are never intercepted, so booking data is never served stale.
self.addEventListener('fetch', event => {
    const { request } = event;
    if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
    event.respondWith(fetch(request).then(response => {
        if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then(cache => cache.put(request, copy));
        }
        return response;
    }).catch(() => caches.match(request, { ignoreSearch: true })));
});
