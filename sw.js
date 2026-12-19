// Gintz Bros service worker.
// 1) Always loads the newest version of the app, so updates show up without reinstalling.
// 2) Streams Drive audio/video with the user's sign-in, so stories start playing right away.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
// The app sends its newest sign-in here, so long stories keep playing after the old one runs out
let latestToken = null;
self.addEventListener('message', e => { if (e.data && e.data.tok) latestToken = e.data.tok; });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.mode === 'navigate' && url.origin === self.location.origin) {
    e.respondWith(fetch(e.request, { cache: 'no-store' }).catch(() => fetch(e.request)));
    return;
  }
  const m = url.pathname.match(/\/drive-media\/([A-Za-z0-9_-]+)$/);
  if (!m) return; // everything else goes to the network as normal
  const headers = { Authorization: 'Bearer ' + (latestToken || url.searchParams.get('t')) };
  const range = e.request.headers.get('Range');
  if (range) headers.Range = range;
  e.respondWith(fetch(`https://www.googleapis.com/drive/v3/files/${m[1]}?alt=media&supportsAllDrives=true`, { headers }));
});
