const { touch } = require('../../services/feedback.js');
const { today, addDays, dateDistance, isValidDate } = require('../../domain/calendar.js');
const { parts, rangeLabel } = require('../../domain/handbook.js');
const recordExport = require('../../services/record-export.js');
const { loadOverview, hide, resultData } = require('../../services/page-state.js');

const HISTORY_TTL = 30000;

const modes = [
  { key: 'all', label: '全部日期' },
  { key: 'recent', label: '近 30 天' },
  { key: 'custom', label: '自选日期' }
];

function recentDates() {
  const endDate = today(Date.now());
  return { startDate: addDays(endDate, -29), endDate };
}

async function request(action, name) {
  const { env, dataMode } = getApp().globalData;
  if (dataMode !== 'cloud' || !wx.cloud) throw Error('请在云端模式查看手账。');
  const { result } = await wx.cloud.callFunction({
    name: 'piggymiExport',
    config: { env },
    data: { action, ...(name ? { name } : {}) }
  });
  if (!result) throw Error('导出历史暂时无法读取。');
  return resultData(result);
}

function fileView(item) {
  const dateLabel = item.modifiedAt
    ? new Date(item.modifiedAt + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
    : '时间未知';
  return {
    ...item, dateLabel,
    rangeLabel: item.dateScope === 'legacy' || !item.dateScope ? '回忆手账' : rangeLabel(item.range),
    sizeLabel: recordExport.sizeLabel(item.size)
  };
}

Page({
  updateTopics: [],
  data: {
    modes, dateMode: 'all', shownDays: 30, startDate: '', endDate: '', customStart: '', customEnd: '',
    tab: 'create', exportParts: parts, exportComments: true,
    selectedCount: parts.filter(part => part.checked).length, hasJournal: true,
    exporting: false, exportNote: '', exportDone: null, error: '',
    items: [], historyLoading: false, historyError: '', active: '',
    loading: true, refreshError: '', space: null, profile: null
  },
  getApplication() { return getApp(); },
  getPlatform() { return wx; },
  onLoad(options) {
    const { startDate, endDate } = recentDates();
    this.setData({ startDate, endDate, customStart: startDate, customEnd: endDate,
      tab: options && options.tab === 'history' ? 'history' : 'create' });
  },
  async onShow() {
    const ready = await loadOverview(this);
    if (ready && this.data.tab === 'history' && this.historyNeedsRefresh()) await this.loadHistory();
  },
  historyNeedsRefresh() {
    return !this._historyLoaded || Date.now() - this._historyReadAt >= HISTORY_TTL;
  },
  onHide() { hide(this); },
  onUnload() { this._disposed = true; hide(this); },
  onScopeCleared() {
    this._historyLoaded = false;
    this.setData({ items: [], historyLoading: false, historyError: '', active: '', exporting: false, exportDone: null, exportNote: '' });
  },
  accountGuard() {
    const { session } = getApp().globalData;
    const userId = session.currentUserId();
    const version = session.version && session.version();
    return () => !this._disposed && session.currentUserId() === userId &&
      (!session.version || session.version() === version);
  },
  async onPullDownRefresh() {
    try {
      if (this.data.exporting || this.data.active) return;
      if (await loadOverview(this, { force: true }) && this.data.tab === 'history') await this.loadHistory();
    } finally { wx.stopPullDownRefresh(); }
  },
  onSelectTab(event) {
    if (this.data.exporting || this.data.historyLoading || this.data.active) return;
    const { tab } = event.currentTarget.dataset;
    if ((tab !== 'create' && tab !== 'history') || tab === this.data.tab) return;
    touch(wx);
    this.setData({ tab });
    if (tab === 'history' && this.historyNeedsRefresh()) return this.loadHistory();
  },
  onDateMode(event) {
    if (this.data.exporting) return;
    const { mode } = event.currentTarget.dataset;
    if (mode === this.data.dateMode || !modes.some(option => option.key === mode)) return;
    touch(wx);
    const { startDate, endDate } = mode === 'custom'
      ? { startDate: this.data.customStart, endDate: this.data.customEnd } : recentDates();
    this.setData({ dateMode: mode, startDate, endDate, shownDays: dateDistance(startDate, endDate) + 1, exportDone: null, error: '', exportNote: '' });
  },
  onDateChange(event) {
    if (this.data.exporting || this.data.dateMode !== 'custom') return;
    const { edge } = event.currentTarget.dataset;
    const date = event.detail.value;
    if (!['start', 'end'].includes(edge) || !isValidDate(date)) return;
    const startDate = edge === 'start' || date < this.data.startDate ? date : this.data.startDate;
    const endDate = edge === 'end' || date > this.data.endDate ? date : this.data.endDate;
    if (startDate === this.data.startDate && endDate === this.data.endDate) return;
    touch(wx);
    this.setData({ startDate, endDate, customStart: startDate, customEnd: endDate,
      shownDays: dateDistance(startDate, endDate) + 1, exportDone: null, error: '', exportNote: '' });
  },
  onExportParts(event) {
    if (this.data.exporting) return;
    const key = event.currentTarget.dataset.key;
    if (!parts.some(part => part.key === key)) return;
    const selected = new Set(this.data.exportParts.filter(part => part.checked).map(part => part.key));
    if (selected.has(key)) selected.delete(key);
    else selected.add(key);
    touch(wx);
    this.setData({
      exportParts: parts.map(part => ({ ...part, checked: selected.has(part.key) })),
      selectedCount: selected.size, hasJournal: selected.has('moments') || selected.has('memories'),
      exportDone: null, error: '', exportNote: ''
    });
  },
  onExportComments(event) {
    if (this.data.exporting) return;
    touch(wx);
    this.setData({ exportComments: event.detail.value, exportDone: null, error: '', exportNote: '' });
  },
  async onExportRecords() {
    if (this.data.loading || this.data.exporting || !this.data.selectedCount || !this.data.profile) return;
    touch(wx);
    const { dateMode, startDate, endDate } = this.data;
    const range = dateMode === 'all' ? undefined : dateMode === 'recent' ? recentDates() : { startDate, endDate };
    if (range) this.setData({ ...range, shownDays: dateDistance(range.startDate, range.endDate) + 1 });
    const active = this.accountGuard();
    if (await recordExport.run(this, wx, getApp(), { dateRange: range, active }) && active()) {
      this._historyLoaded = false;
    }
  },
  onCopyExportLink() {
    touch(wx);
    return recordExport.copyDownloadLink(this, wx, getApp().globalData);
  },
  async loadHistory() {
    if (this.data.historyLoading || this.data.active || !this.data.profile) return;
    const active = this.accountGuard();
    this.setData({ historyLoading: true, historyError: '' });
    try {
      const { items } = await request('history.list');
      if (!active()) return;
      if (!Array.isArray(items)) throw Error('云端导出服务版本不匹配，请更新云函数后重试。');
      this.setData({ items: items.map(fileView) });
      this._historyLoaded = true;
      this._historyReadAt = Date.now();
    } catch (error) {
      if (active()) this.setData({ historyError: error.message || '导出历史读取失败，请重试。' });
    } finally {
      if (active()) this.setData({ historyLoading: false });
    }
  },
  async onDownload(event) {
    if (this.data.active || this.data.historyLoading) return;
    touch(wx);
    const { name } = event.currentTarget.dataset;
    const active = this.accountGuard();
    this.setData({ active: name, historyError: '' });
    try {
      const { url } = await request('history.download', name);
      if (!active()) return;
      await wx.setClipboardData({ data: url });
      if (active()) wx.showToast({ title: '已复制，请用浏览器下载', icon: 'none' });
    } catch (error) {
      if (active()) this.setData({ historyError: error.message || '下载链接获取失败，请重试。' });
    } finally {
      if (active()) this.setData({ active: '' });
    }
  },
  async onDelete(event) {
    if (this.data.active || this.data.historyLoading) return;
    touch(wx);
    const { name } = event.currentTarget.dataset;
    const active = this.accountGuard();
    this.setData({ active: name, historyError: '' });
    try {
      const { confirm } = await wx.showModal({
        title: '删除这份手账？',
        content: '此操作会永久删除云端 Word 文件，原始记录、照片及已下载的副本仍会保留。',
        confirmText: '删除',
        confirmColor: '#a34047'
      });
      if (!confirm || !active()) return;
      await request('history.delete', name);
      if (active()) this.setData({ items: this.data.items.filter(item => item.name !== name) });
    } catch (error) {
      if (active()) this.setData({ historyError: error.message || '删除失败，请重试。' });
    } finally {
      if (active()) this.setData({ active: '' });
    }
  }
});
