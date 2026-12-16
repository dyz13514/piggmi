const { repeatLabels } = require('../../domain/countdown-schedule.js');
const { touch } = require('../../services/feedback.js');
const display = require('../../services/countdown-display.js');
const { readPages } = require('../../services/read-cache.js');
const { loadOverview, refresh, runAction, hide, current, resultData } = require('../../services/page-state.js');
const { confirmation } = require('../../services/content-ui.js');
Page({
  updateTopics: ['countdown'],
  data: { loading: false, busy: false, error: '', profile: null, space: null, members: [], items: [], hidePast: false, repeatLabels },
  onPullDownRefresh() { return refresh(this); },
  getApplication() { return getApp(); },
  onShow() { return loadOverview(this); },
  onHide() { hide(this); }, onUnload() { hide(this); },
  async onOverviewLoaded(profile, space, ticket) {
    if (!space) return;
    const result = resultData(await readPages(ticket.state.client, 'countdown.list', { order: 'upcoming' }, Infinity));
    if (!current(this, ticket)) return;
    this._records = result.items;
    this._settingsKey = display.storageKey(ticket.state, profile, space);
    this.showSettings(display.load(wx, this._settingsKey));
  },
  showSettings(settings) {
    this._settings = settings;
    this.setData({ items: display.withVisibility(this._records, settings), hidePast: settings.hidePast });
  },
  saveSettings(patch) {
    if (this.data.loading || this.data.busy || !this.data.space || !this._settingsKey) return;
    const state = this.getApplication().globalData;
    if (state.session.currentUserId() !== this.data.profile._id ||
        this._settingsKey !== display.storageKey(state, this.data.profile, this.data.space)) return;
    const settings = { ...this._settings, ...patch };
    try {
      wx.setStorageSync(this._settingsKey, settings);
      this.showSettings(settings);
      this.setData({ error: '' });
      touch(wx);
    } catch (_) {
      this.showSettings(this._settings);
      this.setData({ error: '倒计时显示设置未保存，请重试。' });
    }
  },
  onHidePast(event) { this.saveSettings({ hidePast: event.detail.value }); },
  onToggle(event) {
    if (!this._settings) return;
    const id = event.currentTarget.dataset.id;
    const hidden = this._settings.hidden.filter(value => value !== id);
    if (!event.detail.value) hidden.push(id);
    this.saveSettings({ hidden });
  },
  onRetry() { return refresh(this); },
  onCreate() { touch(wx); wx.navigateTo({ url: '/pages/countdown-edit/index' }); },
  onPlan(event){wx.navigateTo({url:'/pages/meeting/index?id='+encodeURIComponent(event.currentTarget.dataset.id)});},
  onEdit(event) { wx.navigateTo({ url: `/pages/countdown-edit/index?id=${encodeURIComponent(event.currentTarget.dataset.id)}` }); },
  onDelete(event) {
    return runAction(this, async (client, ticket) => {
      const confirmed = await confirmation(wx, '删除倒计时', '删除后，这个事件也会从「此刻」移除。');
      return confirmed && current(this, ticket) ? client.call('countdown.delete', { id: event.currentTarget.dataset.id }) : { ok: true, data: null };
    }, result => { if (result) return this.onShow(); });
  },
  onGoHome() { wx.switchTab({ url: '/pages/index/index' }); }
});
