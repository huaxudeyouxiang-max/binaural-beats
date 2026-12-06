const CACHE = "binaural-v18";
const AUDIO_CACHE = "binaural-audio-v4";
const ASSETS = [
  "./binaural-beats.html", "./binaural.webmanifest",
  "./icon-180.png", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png",
  "./audio/breath-inhale.mp3", "./audio/breath-hold.mp3", "./audio/breath-exhale.mp3"
];

self.addEventListener("install", function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){ return c.addAll(ASSETS); }).then(function(){ return self.skipWaiting(); }));
});

self.addEventListener("activate", function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){ return k !== CACHE && k !== AUDIO_CACHE; }).map(function(k){ return caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }));
});

function isAudio(url){ return /\/audio\/[^/]+\.(mp3|m4a)$/i.test(new URL(url).pathname); }

// 已缓存的音频地址（fetch 事件里必须同步判断是否拦截）
const cachedSet = new Set();
function loadCachedSet(){
  return caches.open(AUDIO_CACHE).then(function(c){ return c.keys(); })
    .then(function(reqs){ reqs.forEach(function(r){ cachedSet.add(r.url); }); }).catch(function(){});
}
loadCachedSet();

// 用缓存里的整份文件回应 Range 请求（iOS Safari 播放媒体必须拿到 206）
function rangeResponse(full, rangeHeader){
  return full.arrayBuffer().then(function(buf){
    var size = buf.byteLength;
    var m = /bytes=(\d*)-(\d*)/.exec(rangeHeader || "");
    var start = 0, end = size - 1;
    if (m) {
      if (m[1] === "" && m[2] !== "") { start = Math.max(0, size - parseInt(m[2], 10)); }
      else {
        start = parseInt(m[1] || "0", 10);
        if (m[2] !== "") { end = Math.min(size - 1, parseInt(m[2], 10)); }
      }
    }
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + size } });
    }
    return new Response(buf.slice(start, end + 1), {
      status: 206,
      headers: {
        "Content-Type": full.headers.get("Content-Type") || "audio/mpeg",
        "Content-Range": "bytes " + start + "-" + end + "/" + size,
        "Content-Length": String(end - start + 1),
        "Accept-Ranges": "bytes"
      }
    });
  });
}

self.addEventListener("fetch", function(e){
  var req = e.request;
  if (req.method !== "GET") { return; }
  if (new URL(req.url).origin !== self.location.origin) { return; }

  if (req.mode === "navigate") {
    e.respondWith(fetch(req).then(function(resp){
      if (resp && resp.ok) {
        var copy = resp.clone();
        caches.open(CACHE).then(function(c){ return c.put(req, copy); }).catch(function(){});
      }
      return resp;
    }).catch(function(){
      return caches.match(req).then(function(r){ return r || caches.match("./binaural-beats.html"); });
    }));
    return;
  }

  if (isAudio(req.url)) {
    var url = req.url.split("#")[0];
    var range = req.headers.get("range");
    // <audio> 的分段请求：已缓存才由 SW 回应，否则完全不拦截，交给浏览器原生边下边播。
    // 以前由 SW 转发分段请求并在后台再整份下载一次，慢网下几秒后请求会被中断（播放报网络错误）。
    if (range && !cachedSet.has(url)) { return; }
    e.respondWith(caches.match(url).then(function(hit){
      if (hit) { return range ? rangeResponse(hit, range) : hit; }
      if (!range) {
        return fetch(req).then(function(resp){
          if (resp && resp.status === 200) {
            var copy = resp.clone();
            caches.open(AUDIO_CACHE).then(function(c){ return c.put(url, copy); }).then(function(){ cachedSet.add(url); }).catch(function(){});
          }
          return resp;
        }).catch(function(){ return new Response(null, { status: 504 }); });
      }
      return fetch(req).catch(function(){ return new Response(null, { status: 504 }); });
    }));
    return;
  }

  e.respondWith(caches.match(req).then(function(r){
    if (r) { return r; }
    return fetch(req).then(function(resp){
      if (resp && resp.status === 200) {
        var copy = resp.clone();
        caches.open(CACHE).then(function(c){ return c.put(req, copy); }).catch(function(){});
      }
      return resp;
    }).catch(function(){ return new Response(null, { status: 504 }); });
  }));
});
