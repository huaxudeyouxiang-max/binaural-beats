// 云存储权限是「仅创建者及管理员可读写」，小程序端读不到；
// 这里以管理员身份把白名单里的音频文件换成临时链接（有效期 1 天）。
const cloud = require("wx-server-sdk");
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const PREFIX = "cloud://h1-d7gwpim6lc19e6b25.6831-h1-d7gwpim6lc19e6b25-1551871479/audio/";
const ALLOWED = /^[a-z0-9-]+\.(mp3|m4a)$/;
const MAX_AGE = 86400;

exports.main = async (event) => {
  const files = (Array.isArray(event.files) ? event.files : []).filter((f) => typeof f === "string" && ALLOWED.test(f)).slice(0, 50);
  if (!files.length) { return { ok: false, error: "no files" }; }
  const res = await cloud.getTempFileURL({ fileList: files.map((f) => ({ fileID: PREFIX + f, maxAge: MAX_AGE })) });
  const urls = {};
  (res.fileList || []).forEach((it, i) => { if (it.status === 0 && it.tempFileURL) { urls[files[i]] = it.tempFileURL; } });
  return { ok: true, urls: urls, expiresIn: MAX_AGE };
};
