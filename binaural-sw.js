const CACHE = "binaural-v8";
// 只预缓存小文件：13MB 的主页在部分手机上缓存会失败，导致 SW 装不上或缓存半截
const ASSETS = ["./binaural.webmanifest", "./icon-180.png", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png"];

function offlinePage(){
  return new Response(
    '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>加载失败 · 脑波调频音乐</title></head>' +
    '<body style="margin:0;background:#f3f6fc;color:#1a2333;font-family:system-ui,sans-serif;' +
    'display:flex;align-items:center;justify-content:center;height:100vh;text-align:center;padding:24px">' +
    '<div><h2 style="font-size:20px">没能加载</h2>' +
    '<p style="color:#65728a;font-size:14px;line-height:1.7">请检查网络后刷新页面。<br>' +
    '如果反复出现，到浏览器设置里清除本站数据再打开。</p></div></body></html>',
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
  );
}

self.addEventListener("install", function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){ return c.addAll(ASSETS); }).then(function(){ return self.skipWaiting(); }));
});

self.addEventListener("activate", function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){ return k !== CACHE; }).map(function(k){ return caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }));
});

function cachedPage(){
  return caches.match("./binaural-beats.html").then(function(r){
    if (!r) { return null; }
    return r.clone().blob().then(function(b){
      return b.size > 13000000 ? r : null;
    }).catch(function(){ return null; });
  }).catch(function(){ return null; });
}

self.addEventListener("fetch", function(e){
  var req = e.request;
  if (req.method !== "GET") { return; }
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).then(function(resp){
      if (resp && resp.ok) {
        var copy = resp.clone();
        caches.open(CACHE).then(function(c){ return c.put(req, copy); }).catch(function(){});
      }
      return resp;
    }).catch(function(){
      return cachedPage().then(function(r){ return r || offlinePage(); });
    }));
    return;
  }
  e.respondWith(caches.match(req).then(function(r){
    if (r) { return r; }
    return fetch(req).then(function(resp){
      var copy = resp.clone();
      caches.open(CACHE).then(function(c){ return c.put(req, copy); }).catch(function(){});
      return resp;
    }).catch(function(){ return cachedPage(); });
  }));
});