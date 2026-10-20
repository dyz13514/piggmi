const { touch } = require('../../services/feedback.js');
const { readPages, readingClient } = require('../../services/read-cache.js');
const { loadOverview, refresh, runAction, hide, current, resultData } = require('../../services/page-state.js');
const { confirmation } = require('../../services/content-ui.js');
Page({
  updateTopics: ['countdown'],
  data: { loading: false, busy: false, error: '', profile: null, space: null, members: [], items: [], nextCursor: null },
  onPullDownRefresh() { return refresh(this); },
  getApplication() { return getApp(); },
  onShow() { return loadOverview(this); },
  onHide() { hide(this); }, onUnload() { hide(this); },
  async onOverviewLoaded(profile, space, ticket) {
    if (!space) return;
    const result = resultData(await readPages(ticket.state.client,'countdown.list',{},this.data.items.length));
    if (current(this, ticket)) this.setData({ items: result.items, nextCursor: result.nextCursor });
  },
  onRetry() { return refresh(this); },
  onLoadMore() {
    if (!this.data.nextCursor) return;
    return runAction(this, client => readingClient(client).call('countdown.list', { cursor: this.data.nextCursor }), result => this.setData({ items: this.data.items.concat(result.items), nextCursor: result.nextCursor }));
  },
  onCreate() { touch(wx); wx.navigateTo({ url: '/pages/countdown-edit/index' }); },
  onPlan(event){wx.navigateTo({url:'/pages/meeting/index?id='+encodeURIComponent(event.currentTarget.dataset.id)});},
  onEdit(event) { wx.navigateTo({ url: `/pages/countdown-edit/index?id=${encodeURIComponent(event.currentTarget.dataset.id)}` }); },
  onFeature(event) { return runAction(this, client => client.call('countdown.feature', { id: event.currentTarget.dataset.id, featured: !event.currentTarget.dataset.featured }), () => {touch(wx);return this.onShow();}); },
  onDelete(event) {
    return runAction(this, async (client, ticket) => {
      const confirmed = await confirmation(wx, '删除倒计时', '删除后，这个事件也会从「此刻」移除。');
      return confirmed && current(this, ticket) ? client.call('countdown.delete', { id: event.currentTarget.dataset.id }) : { ok: true, data: null };
    }, result => { if (result) return this.onShow(); });
  },
  onGoHome() { wx.switchTab({ url: '/pages/index/index' }); }
});
