// Gintz Bros service worker.
// 1) Always loads the newest version of the app, so updates show up without reinstalling.
// 2) Keeps a copy of the app so it opens out of service (for backcountry treasure).
// 3) Map areas saved for no service show up out in the desert.
// 4) Streams Drive audio/video in small pieces, so stories start playing right away (iPhone too).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

// The app sends its newest sign-in here, so long stories keep playing after the old one runs out
let latestToken = null;
self.addEventListener('message', e => { if (e.data && e.data.tok) latestToken = e.data.tok; });

const SHELL = 'gb-shell-1';   // saved copy of the app for when there's no service
const CHUNK = 1024 * 1024; // 1 MB pieces: about a minute of story each

async function mediaPiece(id, url, request){
  const token = latestToken || url.searchParams.get('t');
  const size = +url.searchParams.get('s');
  const type = url.searchParams.get('m') || 'audio/mpeg';
  const src = `https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`;
  const auth = { Authorization: 'Bearer ' + token };
  if (!size) return fetch(src, { headers: auth }); // size unknown: plain download

  // Work out which piece the player wants. Drive hides its own "Content-Range" answer from
  // web pages, and iPhones won't play without it, so we build the answer ourselves.
  const m = /bytes=(\d+)-(\d*)/.exec(request.headers.get('Range') || '');
  const start = m ? +m[1] : 0;
  if (start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  const end = Math.min(m && m[2] ? +m[2] : start + CHUNK - 1, start + CHUNK - 1, size - 1);
  const r = await fetch(src, { headers: { ...auth, Range: `bytes=${start}-${end}` } });
  if (!r.ok) return r;
  const body = await r.arrayBuffer();
  return new Response(body, { status: 206, headers: {
    'Content-Type': type,
    'Content-Length': String(body.byteLength),
    'Content-Range': `bytes ${start}-${start + body.byteLength - 1}/${size}`,
    'Accept-Ranges': 'bytes'
  }});
}

// Pop-up notifications sent by the family helper
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch(x){ d = { title: 'Gintz Bros', body: e.data ? e.data.text() : 'New message' }; }
  // 📞 someone is calling: a pop-up that stays until it's tapped, and the open app (if any) rings too
  if (d.type === 'call') {
    const info = { room: d.room, from: d.from || 'Family', video: !!d.video, t: Date.now() };
    e.waitUntil(Promise.all([
      self.registration.showNotification(d.title || '📞 Someone is calling you', {
        body: d.body || 'Tap here to answer.', icon: 'icon-192.png', badge: 'icon-192.png', tag: 'gb-call',
        renotify: true, requireInteraction: true, vibrate: [600, 300, 600, 300, 600, 300, 600], data: { call: info } }),
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => list.forEach(c => c.postMessage({ gbcall: info })))
    ]));
    return;
  }
  // the caller gave up: swap the ringing pop-up for "Missed call"
  if (d.type === 'missed') {
    e.waitUntil(self.registration.getNotifications({ tag: 'gb-call' }).then(ns => ns.forEach(n => n.close())).then(() => Promise.all([
      self.registration.showNotification(d.title || 'Missed call', { body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', tag: 'gb-missed', data: { section: '' } }),
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => list.forEach(c => c.postMessage({ gbmissed: d.room })))
    ])));
    return;
  }
  // 💬 a private text (Talk Directly)
  if (d.type === 'msg') {
    e.waitUntil(Promise.all([
      self.registration.showNotification(d.title || '💬 New message', { body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png',
        tag: 'gb-msg-' + d.tid, renotify: true, vibrate: [200, 100, 200], data: { msg: d.tid } }),
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => list.forEach(c => c.postMessage({ gbmsg: d.tid })))
    ]));
    return;
  }
  e.waitUntil(self.registration.showNotification(d.title || 'Gintz Bros', {
    body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', tag: 'gb-' + (d.section || 'msg'),
    renotify: true, data: { section: d.section || '' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const data = e.notification.data || {};
  let url;
  if (data.call) {
    const c = data.call;
    url = './?' + new URLSearchParams({ call: c.room, from: c.from, video: c.video ? '1' : '0', t: String(c.t || Date.now()) });
  } else if (data.msg) {
    url = './?msg=' + encodeURIComponent(data.msg);
  } else {
    const sec = data.section;
    url = './' + (sec ? '?open=' + encodeURIComponent(sec) : '');
  }
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) {
      if ('focus' in c) {
        // app already open and ringing? just bring it up instead of reloading it
        if (data.call) { c.postMessage({ gbcall: data.call }); return c.focus(); }
        c.navigate(url).catch(() => {}); return c.focus();
      }
    }
    return self.clients.openWindow(url);
  }));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // the app page: always the newest from the internet, but keep a copy so it still opens with no service
  if (e.request.mode === 'navigate' && url.origin === self.location.origin) {
    e.respondWith(fetch(e.request, { cache: 'no-store' }).then(r => {
      if (r.ok) { const c = r.clone(); caches.open(SHELL).then(k => k.put('./', c)); }
      return r;
    }).catch(() => caches.open(SHELL).then(k => k.match('./')).then(r => r || fetch(e.request))));
    return;
  }
  // the map's code and old-style font: keep copies so the map works out of service
  if (e.request.method === 'GET' && /cdnjs\.cloudflare\.com\/ajax\/libs\/leaflet|fonts\.(googleapis|gstatic)\.com/.test(url.href)) {
    e.respondWith(caches.open(SHELL).then(k => k.match(e.request).then(hit => hit || fetch(e.request).then(r => { k.put(e.request, r.clone()); return r; }))));
    return;
  }
  // the app's own pictures and files: internet first, saved copy if there's no service
  if (e.request.method === 'GET' && url.origin === self.location.origin && !url.search && !url.pathname.includes('/drive-media/')) {
    e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(SHELL).then(k => k.put(e.request, c)); } return r; })
      .catch(() => caches.open(SHELL).then(k => k.match(e.request)).then(r => r || Response.error())));
    return;
  }
  // map pictures and trail lines: internet first; if there's no service, use the areas saved with "Save this area"
  if (e.request.method === 'GET' && /^(server\.arcgisonline\.com|gis\.blm\.gov|apps\.fs\.usda\.gov)$/.test(url.hostname)) {
    e.respondWith(fetch(e.request).catch(() => caches.open('gb-tiles').then(k => k.match(e.request.url)).then(r => r || Response.error())));
    return;
  }
  const m = url.pathname.match(/\/drive-media\/([A-Za-z0-9_-]+)$/);
  if (!m) return; // everything else goes to the network as normal
  e.respondWith(mediaPiece(m[1], url, e.request));
});
