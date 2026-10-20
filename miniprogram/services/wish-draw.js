const { resultData } = require('./page-state.js');
const { readingClient } = require('./read-cache.js');
const { wishView, requestId } = require('./content-ui.js');
const { preferences, touch, hapticSequence } = require('./feedback.js');
const { categoryValues } = require('../domain/wish-categories.js');
const { setDockHidden } = require('./dock-visibility.js');

const drawDefaults = {
  drawOpen: false, drawStage: 'choose', drawCategory: 'all', drawItems: [], drawCursor: null,
  drawSelected: [], drawInput: '', drawError: '', drawLoading: false, drawing: false,
  drawResult: null, drawChosen: false
};
const sameTitle = (left, right) => left.trim().toLowerCase() === right.trim().toLowerCase();
function pickCandidate(items, random = Math.random) { return items[Math.floor(random() * items.length)]; }
function resetDraw(page) {
  if(page._stopDrawHaptics)page._stopDrawHaptics();page._stopDrawHaptics=null;
  if (page._drawTimer) clearTimeout(page._drawTimer);
  page._drawTimer = null;
  page._drawGeneration = (page._drawGeneration || 0) + 1;
  page.setData({ ...drawDefaults, drawItems: [], drawSelected: [] });
  setDockHidden(page,'wish-draw',false);
}
function selection(page, items) {
  page.setData({ drawSelected: items, drawError: '', drawResult: null, drawChosen: false,
    drawItems: page.data.drawItems.map(item => ({ ...item, selected: items.some(value => value.wishId === item._id) })) });
}
function addCandidate(page, item) {
  if (page.data.drawSelected.some(value => sameTitle(value.title, item.title))) { page.setData({ drawError: '这个选项已经在候选里了。' }); return; }
  if (page.data.drawSelected.length >= 50) { page.setData({ drawError: '一次最多选 50 个，先从这些里面挑吧。' }); return; }
  selection(page, [...page.data.drawSelected, item]);
  return true;
}
// Requests and delayed reveals belong to one visible panel, identity and relationship scope.
async function drawRequest(page, operation) {
  if (!page.data.drawOpen || page.data.drawLoading || page.data.drawing) return;
  const state = page.getApplication().globalData, session = state.session;
  const userId = session.currentUserId(), version = session.version ? session.version() : 0;
  const generation = page._drawGeneration = (page._drawGeneration || 0) + 1, scope = page._loadedScope;
  const active = () => page._visible && page.data.drawOpen && page._drawGeneration === generation && page._loadedScope === scope && session.currentUserId() === userId && (!session.version || session.version() === version);
  if (!page.data.profile || page.data.profile._id !== userId) { resetDraw(page); return; }
  page.setData({ drawLoading: true, drawError: '' });
  try { await operation(readingClient(state.client, true), active); }
  catch (error) { if (active()) page.setData({ drawError: error.message || '暂时无法读取心愿，请重试。' }); }
  finally { if (active()) page.setData({ drawLoading: false }); }
}
async function loadCandidates(page, append = false) {
  return drawRequest(page, async (client, active) => {
    const result = resultData(await client.call('wish.list', { visibility: 'shared', category: page.data.drawCategory, pendingOnly: true, ...(append ? { cursor: page.data.drawCursor } : {}) }));
    if (!active()) return;
    const records = append ? [...page.data.drawItems, ...result.items] : result.items;
    page.setData({ drawItems: records.map(record => ({ ...wishView(record), selected: page.data.drawSelected.some(item => item.wishId === record._id) })), drawCursor: result.nextCursor });
  });
}
const drawHandlers = {
  onDrawOpen() {
    if (!this.data.space || this.data.loading || this.data.busy || this.data.refreshing) return;
    resetDraw(this);
    this.setData({ drawOpen: true, drawCategory: this.data.category || 'all' });
    touch(this.getPlatform());
    setDockHidden(this,'wish-draw',true);
    return loadCandidates(this);
  },
  onDrawClose() { resetDraw(this); },
  onDrawRetry() { return loadCandidates(this); },
  onDrawMore() { if (this.data.drawCursor) return loadCandidates(this, true); },
  onDrawCategory(event) {
    const category = event.currentTarget.dataset.category;
    if (this.data.drawLoading || this.data.drawing || !['all', ...categoryValues].includes(category) || category === this.data.drawCategory) return;
    this.setData({ drawCategory: category, drawItems: [], drawCursor: null });
    touch(this.getPlatform());
    return loadCandidates(this);
  },
  onDrawToggle(event) {
    if (this.data.drawLoading || this.data.drawing) return;
    const item = this.data.drawItems.find(value => value._id === event.currentTarget.dataset.id);
    if (!item) return;
    const chosen = this.data.drawSelected.find(value => value.wishId === item._id);
    if (chosen) {selection(this, this.data.drawSelected.filter(value => value.key !== chosen.key));touch(this.getPlatform());}
    else if(addCandidate(this, { key: `wish:${item._id}`, wishId: item._id, title: item.title, category: item.category, temporary: false }))touch(this.getPlatform());
  },
  onDrawInput(event) { this.setData({ drawInput: event.detail.value }); },
  onDrawAdd() {
    if (this.data.drawing || this.data.drawLoading) return;
    const title = this.data.drawInput.trim();
    if (!title || Array.from(title).length > 80) { this.setData({ drawError: '临时选项请填写 1—80 个字符。' }); return; }
    if (addCandidate(this, { key: `temp:${requestId()}`, title, category: 'other', temporary: true })) {this.setData({ drawInput: '' });touch(this.getPlatform());}
  },
  onDrawRemove(event) {
    if (!this.data.drawLoading && !this.data.drawing) {selection(this, this.data.drawSelected.filter(item => item.key !== event.currentTarget.dataset.key));touch(this.getPlatform());}
  },
  onDrawStart() {
    if (this.data.drawSelected.length < 2) { this.setData({ drawError: '至少放入两个选项，再开始抽签。' }); return; }
    return drawRequest(this, async (client, active) => {
      const selected = this.data.drawSelected.slice(), ids = selected.filter(item => !item.temporary).map(item => item.wishId);
      const valid = new Map(); let cursor;
      if (ids.length) do {
        const result = resultData(await client.call('wish.list', { visibility: 'shared', pendingOnly: true, ids, ...(cursor ? { cursor } : {}) }));
        if (!active()) return;
        result.items.forEach(item => valid.set(item._id, item)); cursor = result.nextCursor;
      } while (cursor);
      if (!active()) return;
      const available = selected.filter(item => item.temporary || valid.has(item.wishId)).map(item => item.temporary ? item : { ...item, title: valid.get(item.wishId).title, category: valid.get(item.wishId).category });
      // A changed wish must be reviewed before a draw; never silently substitute a new pool.
      if (available.length !== selected.length || available.some((item, index) => item.title !== selected[index].title)) {
        this.setData({ drawItems: this.data.drawItems.filter(item => !ids.includes(item._id) || valid.has(item._id)).map(item => valid.has(item._id) ? wishView(valid.get(item._id)) : item) });
        selection(this, available); this.setData({ drawStage: 'choose', drawError: '有候选心愿已变更或不再可用，请重新确认后抽签。' });
        return;
      }
      const winner = pickCandidate(available), platform = this.getPlatform();
      const reveal = () => {
        this._drawTimer = null;
        if(this._stopDrawHaptics)this._stopDrawHaptics();this._stopDrawHaptics=null;
        if (!active()) return;
        this.setData({ drawing: false, drawResult: winner }); touch(platform);
      };
      const motion = preferences(platform).motion;
      this.setData({ drawStage: 'result', drawing: motion, drawResult: null, drawChosen: false });
      touch(platform);
      if (motion) {this._stopDrawHaptics=hapticSequence(platform,[320,720,1160],active);this._drawTimer = setTimeout(reveal, 1800);}
      else reveal();
    });
  },
  onDrawBack() { if (!this.data.drawing && !this.data.drawLoading) this.setData({ drawStage: 'choose', drawResult: null, drawChosen: false, drawError: '' }); },
  onDrawChoose() {
    if (!this.data.drawResult || this.data.drawing || this.data.drawLoading) return;
    this.setData({ drawChosen: true }); touch(this.getPlatform());
  },
  onDrawSave() {
    const item = this.data.drawResult;
    if (item && item.temporary && !this.data.drawing && !this.data.drawLoading) this.getPlatform().navigateTo({ url: `/pages/wish-edit/index?title=${encodeURIComponent(item.title)}&category=other` });
  }
};
module.exports = { drawDefaults, drawHandlers, resetDraw, pickCandidate };
