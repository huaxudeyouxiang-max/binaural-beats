// 云开发环境与音频位置
// USE_CLOUD：音频走云存储（由云函数 URL_FUNC 换临时链接）；
// 设为 false 时走 DEV_BASE（GitHub Pages），只能在开发者工具/真机调试里关掉「校验合法域名」后使用
module.exports = {
  ENV_ID: "h1-d7gwpim6lc19e6b25",
  USE_CLOUD: true,
  URL_FUNC: "audioUrl",
  DEV_BASE: "https://huaxudeyouxiang-max.github.io/binaural-beats/audio/",
  VERSION: "1.0.0"
};
