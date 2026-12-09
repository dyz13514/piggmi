const { touch } = require('../../services/feedback.js');
const { readPages, readingClient } = require('../../services/read-cache.js');
const { loadOverview, refresh, runAction, hide, current, resultData } = require('../../services/page-state.js');
const { wishView, confirmation } = require('../../services/content-ui.js');
const { select, go } = require('../../services/navigation.js');
const { pair, layout } = require('../../services/presentation.js');
const { categoryFilters, categoryValues } = require('../../domain/wish-categories.js');
const { statusFilters, statusValues, matchesStatus } = require('../../domain/wish-status.js');
const { drawDefaults, drawHandlers, resetDraw } = require('../../services/wish-draw.js');
const { renewMedia } = require('../../services/media-refresh.js');
function listFilters(data) {
  return { visibility: data.visibility, status: data.status, ...(data.category !== 'all' ? { category: data.category } : {}), ...(data.query ? { query: data.query } : {}) };
}
Page({
  allowGuest:true,
  updateTopics: ['wish'],
  ...drawHandlers,
  data: { ...drawDefaults, loading: false, busy: false, error: '', profile: null, space: null, members: [], expandedId: '', visibility: 'shared', category: 'all', categoryFilters, status: 'pending', statusLabel: '未实现', statusFilters, statusMenuOpen: false, searchInput: '', query: '', items: [], nextCursor: null, headerUser: null, partner: null, navTop: 48, navHeight: 32 },
  onPullDownRefresh() { return refresh(this); },
  getApplication() { return getApp(); },
  getPlatform() { return wx; },
  onShow() {
    if (!this._visible && this.data.status !== 'pending') this.setData({ status: 'pending', statusLabel: '未实现', items: [], nextCursor: null, expandedId: '' });
    select(this, 1); this.setData(layout(wx)); return loadOverview(this); },
  onHide() { this.cancelSearch(); this.setData({ searchInput: this.data.query, statusMenuOpen: false }); resetDraw(this); hide(this); },
  onUnload() { this.onHide(); },
  onScopeCleared() { this.cancelSearch(); resetDraw(this); this.setData({ searchInput: '', query: '', category: 'all', status: 'pending', statusLabel: '未实现', statusMenuOpen: false }); },
  async onOverviewLoaded(profile, space, ticket) {
    this.setData(pair(profile, space ? space.members : []));
    if (!space) return;
    const result = resultData(await readPages(ticket.state.client,'wish.list',listFilters(this.data),this.data.items.length));
    if (current(this, ticket)) this.setData({ items: result.items.map(wishView), nextCursor: result.nextCursor });
  },
  onFilter(event) {
    const visibility=event.currentTarget.dataset.visibility;if(!['private','shared'].includes(visibility) || visibility===this.data.visibility)return;
    touch(wx);return this.changeFilters({ visibility });
  },
  onCategory(event) { const category = event.currentTarget.dataset.category; if (['all', ...categoryValues].includes(category) && category !== this.data.category) {touch(wx);return this.changeFilters({ category });} },
  onToggleStatusMenu() { if (this.data.busy) return; touch(wx); this.setData({ statusMenuOpen: !this.data.statusMenuOpen }); },
  onCloseStatusMenu() { this.setData({ statusMenuOpen: false }); },
  onStatusFilter(event) {
    const status = event.currentTarget.dataset.status;
    if (this.data.busy || !statusValues.includes(status)) return;
    this.onCloseStatusMenu();
    if (status === this.data.status) return;
    touch(wx);
    return this.changeFilters({ status, statusLabel: statusFilters.find(item => item.value === status).label });
  },
  onResetFilters() {
    this.setData({ searchInput: '', statusMenuOpen: false });
    return this.changeFilters({ category: 'all', query: '', status: 'pending', statusLabel: '未实现' });
  },
  changeFilters(patch) {
    this.cancelSearch();
    this._filterViews = this._filterViews || {};
    this._filterViews[JSON.stringify(listFilters(this.data))] = { items: this.data.items, nextCursor: this.data.nextCursor, expandedId: this.data.expandedId };
    const saved = this._filterViews[JSON.stringify(listFilters({ ...this.data, ...patch }))];
    // Keep a small number of recent views, including their pagination and expansion.
    const keys = Object.keys(this._filterViews);
    if (keys.length > 12) delete this._filterViews[keys[0]];
    this.setData({ ...patch, ...(saved || { items: [], nextCursor: null, expandedId: '' }), listLoading: !saved });
    return this.onShow();
  },
  cancelSearch() { if (this._searchTimer) clearTimeout(this._searchTimer); this._searchTimer = null; },
  onSearchInput(event) {
    this.cancelSearch(); this.setData({ searchInput: event.detail.value });
    this._searchTimer = setTimeout(() => { this._searchTimer = null; if (this._visible) this.onSearch(); }, 300);
  },
  onSearch() { this.cancelSearch(); const query = this.data.searchInput.trim(); if (query !== this.data.query) return this.changeFilters({ query }); },
  onClearSearch() { this.cancelSearch(); this.setData({ searchInput: '' }); if (this.data.query) return this.changeFilters({ query: '' }); },
  onRetry() { this._forceRefresh=true;return this.onShow(); },
  onLoadMore() {
    if (!this.data.nextCursor) return;
    return runAction(this, client => readingClient(client).call('wish.list', { ...listFilters(this.data), cursor: this.data.nextCursor }), result => this.setData({ items: this.data.items.concat(result.items.map(wishView)), nextCursor: result.nextCursor }));
  },
  onCreate() { const entry=this.selectComponent('#create-entry');if(entry)entry.onOpen(); },
  onCreated() { return this.onShow(); },
  onOpen(event) { const id = event.currentTarget.dataset.id; this.setData({ expandedId: this.data.expandedId === id ? '' : id }); },
  onWishPhoto(event) {const {id,path}=event.currentTarget.dataset,record=this.data.items.find(value=>value._id===id);if(record && record.photos.some(value=>value.path===path))wx.previewImage({current:path,urls:record.photos.map(value=>value.path)});},
  onWishPhotoError(event) {const {id,path}=event.currentTarget.dataset;return renewMedia(this,'wish',id,path,record=>this.setData({items:this.data.items.map(value=>value._id===id ? wishView(record) : value)}),()=>{const record=this.data.items.find(value=>value._id===id);if(record)this.setData({items:this.data.items.map(value=>value._id===id ? {...value,photos:value.photos.filter(photo=>photo.path!==path)} : value)});});},
  onEdit(event) { const id = event.currentTarget.dataset.id, record = this.data.items.find(value => value._id === id); if (record && record.ownerId === this.data.profile._id) wx.navigateTo({ url: `/pages/wish-edit/index?id=${encodeURIComponent(id)}` }); },
  onStatus(event) { const { id, status } = event.currentTarget.dataset, record = this.data.items.find(value => value._id === id); if (!record || record.ownerId !== this.data.profile._id || record.status===status) return; return runAction(this, client => client.call('wish.update', { id, status }), async value => {
      touch(wx);
      this._filterViews = {};
      const items = this.data.items.map(item => item._id === id ? wishView(value) : item).filter(item => matchesStatus(item, this.data.status));
      this.setData({ items, expandedId: items.some(item => item._id === this.data.expandedId) ? this.data.expandedId : '' });
      if (value.status === 'fulfilled' && this.data.status !== 'fulfilled' && this.data.status !== 'all' && wx.showToast) wx.showToast({ title: '已实现，可在筛选中查看', icon: 'none' });
      await this.onShow();
    }); },
  onDelete(event) { const id = event.currentTarget.dataset.id, record = this.data.items.find(value => value._id === id); if (!record || record.ownerId !== this.data.profile._id) return; return runAction(this, async (client, ticket) => { const ok = await confirmation(wx, '删除心愿', '这条心愿将不再显示。'); return ok && current(this, ticket) ? client.call('wish.delete', { id }) : { ok: true, data: null }; }, result => { if (result) { this.setData({ expandedId: '' }); return this.onShow(); } }); },
  onGoHome() { go(wx, '/pages/index/index'); }
});
