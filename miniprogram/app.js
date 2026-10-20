const invites = require('./services/invite-state.js');
const config = require('./config/runtime.js');
const { createRuntime } = require('./services/client.js');
const autoUpdate = require('./services/auto-update.js');
App({
  globalData: {},
  onLaunch(options = {}) {
    this.globalData = { ...config, startupError: '' };
    try { Object.assign(this.globalData, createRuntime(wx, config)); }
    catch (error) { this.globalData.startupError = error.message || '初始化失败，请重试。'; }
    autoUpdate.check(wx);
    if (options.path === 'pages/join/index' && options.query) invites.remember(this,wx,options.query.token);
  },
  onShow(options = {}) {
    this.globalData.needsScopeCheck = true;
    if(this.globalData.resumeUpdates)this.globalData.resumeUpdates();
    if (autoUpdate.syncOnShow()) return;
    if (options.path === 'pages/join/index' && options.query) invites.remember(this,wx,options.query.token);
  },
  onHide() { if(this.globalData.pauseUpdates)this.globalData.pauseUpdates(); }
});
