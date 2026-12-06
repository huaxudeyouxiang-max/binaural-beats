// 音频获取：云存储（或开发期的 GitHub Pages）下载 → 缓存到本地用户目录 → 读成 ArrayBuffer
const cfg = require("../config.js");

const fs = wx.getFileSystemManager();
const DIR = wx.env.USER_DATA_PATH + "/audio";
const inflight = {};
let dirReady = false;

function ensureDir() {
  if (dirReady) { return; }
  try { fs.accessSync(DIR); } catch (e) { try { fs.mkdirSync(DIR, true); } catch (e2) {} }
  dirReady = true;
}

function localPath(file) { return DIR + "/" + file; }

function cachedPath(file) {
  try { fs.accessSync(localPath(file)); return localPath(file); } catch (e) { return null; }
}

function useCloud() { return !!(cfg.USE_CLOUD && wx.cloud); }

// 云存储只允许管理员读取，所以由云函数 audioUrl 统一换成临时链接。
// 实测体验版的临时链接只有十来分钟有效（maxAge 不生效），所以只在内存里缓存 URL_TTL。
const URL_KEY = "bw-audio-urls";   // 旧版本存过的长期缓存，启动时清掉
const URL_TTL = 4 * 60 * 1000;
try { wx.removeStorageSync(URL_KEY); } catch (e) {}
let urlMap = null, urlPromise = null;

function allFiles() {
  const F = require("./data.js").FILES;
  return Object.keys(F).map(function (k) { return F[k]; });
}

function loadUrls() {
  if (urlMap && urlMap.exp > Date.now()) { return Promise.resolve(urlMap.urls); }
  if (urlPromise) { return urlPromise; }
  urlPromise = wx.cloud.callFunction({ name: cfg.URL_FUNC, data: { files: allFiles() } }).then(function (r) {
    urlPromise = null;
    const res = r && r.result;
    if (!res || !res.ok) { throw new Error("audioUrl failed"); }
    urlMap = { urls: res.urls, exp: Date.now() + URL_TTL };
    return res.urls;
  }, function (err) { urlPromise = null; throw err; });
  return urlPromise;
}

// fresh：强制重新换链接（长时间流式播放、出错重试时用）
function remoteUrl(file, fresh) {
  if (!useCloud()) { return Promise.resolve(cfg.DEV_BASE + file); }
  if (fresh) { urlMap = null; }
  return loadUrls().then(function (urls) {
    if (urls[file]) { return urls[file]; }
    // 不在常规清单里的文件（如呼吸段 breath-478-3.m4a）：单独换一次链接
    return wx.cloud.callFunction({ name: cfg.URL_FUNC, data: { files: [file] } }).then(function (r) {
      const u = r && r.result && r.result.urls && r.result.urls[file];
      if (!u) { throw new Error("no url for " + file); }
      if (urlMap) { urlMap.urls[file] = u; }
      return u;
    });
  });
}

function fetchToTemp(file) {
  return remoteUrl(file).then(function (url) {
    return new Promise(function (resolve, reject) {
      wx.downloadFile({
        url: url,
        success: function (r) { r.statusCode === 200 ? resolve(r.tempFilePath) : reject(r); },
        fail: reject
      });
    });
  });
}

// 返回本地文件路径（已缓存则直接返回）
function download(file) {
  const hit = cachedPath(file);
  if (hit) { return Promise.resolve(hit); }
  if (inflight[file]) { return inflight[file]; }
  ensureDir();
  const p = fetchToTemp(file).then(function (tmp) {
    try {
      fs.copyFileSync(tmp, localPath(file));
      return localPath(file);
    } catch (e) {
      return tmp; // 空间不够等情况：用临时文件，不缓存
    }
  });
  inflight[file] = p;
  p.then(function () { delete inflight[file]; }, function () { delete inflight[file]; });
  return p;
}

function readArrayBuffer(file) {
  return download(file).then(function (path) {
    return new Promise(function (resolve, reject) {
      fs.readFile({ filePath: path, success: function (r) { resolve(r.data); }, fail: reject });
    });
  });
}

// 给 InnerAudioContext 用的地址：有缓存用本地文件，否则用可直接流式播放的网络地址
function streamUrl(file) {
  const hit = cachedPath(file);
  if (hit) { return Promise.resolve(hit); }
  return remoteUrl(file);
}

// 后台把长音频整份缓存下来，下次离线可用
function cacheInBackground(file) {
  if (cachedPath(file)) { return; }
  download(file).catch(function () {});
}

function cacheSize() {
  let total = 0;
  try {
    fs.readdirSync(DIR).forEach(function (f) {
      try { total += fs.statSync(localPath(f)).size; } catch (e) {}
    });
  } catch (e) {}
  return total;
}

function clearCache() {
  try {
    fs.readdirSync(DIR).forEach(function (f) { try { fs.unlinkSync(localPath(f)); } catch (e) {} });
  } catch (e) {}
}

module.exports = { remoteUrl, loadUrls, download, readArrayBuffer, streamUrl, cacheInBackground, cachedPath, cacheSize, clearCache };
