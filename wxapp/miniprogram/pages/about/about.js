const loader = require("../../utils/loader.js");
const cfg = require("../../config.js");

Page({
  data: { cacheMB: "0.0", version: cfg.VERSION },
  onShow() { this.setData({ cacheMB: (loader.cacheSize() / 1048576).toFixed(1) }); },
  onClear() {
    wx.showModal({
      title: "清除离线缓存", content: "清除后再次播放会重新下载声音。", confirmText: "清除",
      success: (r) => { if (r.confirm) { loader.clearCache(); this.onShow(); wx.showToast({ title: "已清除", icon: "success" }); } }
    });
  },
  onShareAppMessage() { return { title: "双耳节拍是什么？脑波静频白噪音", path: "/pages/index/index" }; }
});
