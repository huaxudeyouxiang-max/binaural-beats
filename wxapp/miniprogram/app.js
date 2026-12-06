const cfg = require("./config.js");

App({
  onLaunch() {
    if (wx.cloud) {
      try { wx.cloud.init({ env: cfg.ENV_ID, traceUser: false }); } catch (e) {}
    }
    // 静音键下也出声，并允许与其他 App 的声音并存
    try { wx.setInnerAudioOption({ obeyMuteSwitch: false, mixWithOther: true }); } catch (e) {}
  }
});
