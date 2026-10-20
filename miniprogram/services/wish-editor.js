const {chooseEditorPhotos,hasUnfinishedPhotos,mediaIds}=require('./editor-photo-upload.js');
const { attachUpdates, flushUpdates } = require('./page-updates.js');
const { loadOverview, refresh, runAction, hide, current, resultData } = require('./page-state.js');
const { requestId, confirmation } = require('./content-ui.js');
const { categories, categoryValues } = require('../domain/wish-categories.js');
const { touch } = require('./feedback.js');
const { editorMeta } = require('./editor-date.js');
const { renewMedia } = require('./media-refresh.js');
function createWishEditPage(platform, getApplication) { return {
  updateTopics: ['wish'],
  data: { loading: false, busy: false, error: '', profile: null, space: null, members: [], editing: false, canEdit: false, title: '', note: '', photos:[], kindIndex: 0, visibilityIndex: 0, categories, category: 'other' },
  onPullDownRefresh() { return refresh(this); },
  getApplication,
  getPlatform() { return platform; },
  onLoad(options) {
    this._disposed=false;this._removedPhotoIds=new Set();
    this.recordId = options.id || '';
    this.initialCategory = categoryValues.includes(options.category) ? options.category : 'other';
    try { this.initialTitle = decodeURIComponent(options.title || ''); } catch (_) { this.initialTitle = ''; }
    if (Array.from(this.initialTitle).length > 80) this.initialTitle = '';
  },
  onShow() {this._visible=true;if(this._picking && this.draftUserId===getApplication().globalData.session.currentUserId()){this.setData({busy:true});attachUpdates(this,getApplication().globalData,()=>loadOverview(this));return;} this.setData({ ...editorMeta(Date.now()),editing: !!this.recordId, canEdit: false }); return loadOverview(this); },
  onHide() { hide(this); },
  onUnload() {this._disposed=true;hide(this);const photos=getApplication().globalData.photos;if(photos)photos.discard([...new Set([...mediaIds(this.data.photos),...(this._removedPhotoIds || [])])].filter(id=>!this._savedMediaIds || !this._savedMediaIds.has(id))).catch(()=>{});},
  async onOverviewLoaded(profile, space, ticket) {
    if (!space) return;
    const key=`${profile._id}/${this.recordId || ''}`;
    if(this.draftKey===key) {this.setData({canEdit:true});return;}
    if (this.draftUserId !== profile._id) {
      if (this.draftUserId) { this.initialTitle = ''; this.initialCategory = 'other'; }
      this.draftUserId = profile._id; this.requestId = requestId();
    }
    this.originalVisibility=null;this.setData({title:'',note:'',photos:[],kindIndex:0,visibilityIndex:0,category:this.initialCategory || 'other'});
    if (!this.requestId) this.requestId = requestId();
    if (!this.recordId) { this.draftKey=key;this.setData({ canEdit: true, title: this.initialTitle || '', category: this.initialCategory || 'other' }); return; }
    const record = resultData(await ticket.state.client.call('wish.get', { id: this.recordId }));
    if (!current(this, ticket)) return;
    if (record.ownerId !== profile._id) throw Error('只有创建者可以编辑这条心愿。');
    this._savedMediaIds=new Set(record.mediaIds);
    this.originalVisibility = record.visibility;
    this.draftKey=key;
    this.setData({ canEdit: true, title: record.title, note: record.note,photos:record.photos || [], category: record.category || 'other', kindIndex: record.kind === 'remembered' ? 1 : 0, visibilityIndex: record.visibility === 'private' ? 1 : 0 });
  },
  onTitleInput(event) { this.setData({ title: event.detail.value }); },
  onNoteInput(event) { this.setData({ note: event.detail.value }); },
  onCategoryChange(event) { const category = event.currentTarget.dataset.category; if (!this.data.busy && categoryValues.includes(category) && category!==this.data.category) {this.setData({ category });touch(platform);} },
  onKindChange(event) { const value=Number(event.currentTarget ? event.currentTarget.dataset.index : event.detail.value);if(!this.data.busy && [0,1].includes(value) && value!==this.data.kindIndex){this.setData({kindIndex:value});touch(platform);} },
  onVisibilityChange(event) { const value=Number(event.currentTarget ? event.currentTarget.dataset.index : event.detail.value);if(!this.data.busy && [0,1].includes(value) && value!==this.data.visibilityIndex){this.setData({visibilityIndex:value});touch(platform);} },
  onRetry() { return refresh(this); },
  async onAddPhotos(event) {
    const retryId=event && event.currentTarget && event.currentTarget.dataset.retry;
    if(!this.data.canEdit || this.data.busy || this._picking || (!retryId && this.data.photos.length>=3))return;
    const state=getApplication().globalData,userId=state.session.currentUserId(),version=state.session.version ? state.session.version() : 0;
    const active=()=>!this._disposed && this.draftUserId===userId && state.session.currentUserId()===userId && (!state.session.version || state.session.version()===version);
    this._picking=true;this.setData({busy:true,error:''});
    try {const photos=await chooseEditorPhotos(this,state,3-this.data.photos.length,active,retryId);if(active() && photos.length)touch(platform);}
    catch(error){if(active())this.setData({error:error.message});}
    finally {this._picking=false;if(active()){this.setData({busy:false});flushUpdates(this);}}
  },
  onRemovePhoto(event) {if(this.data.busy || !this.data.canEdit)return;const id=event.currentTarget.dataset.id;if(!this.data.photos.some(value=>value._id===id))return;this._removedPhotoIds=this._removedPhotoIds || new Set();const uploaded=mediaIds(this.data.photos.filter(value=>value._id===id));if(uploaded.length)this._removedPhotoIds.add(id);this.setData({photos:this.data.photos.filter(value=>value._id!==id)});touch(platform);getApplication().globalData.photos.discard(uploaded).catch(()=>{});},
  onPreview(event) {const path=event.currentTarget.dataset.path,urls=this.data.photos.filter(value=>!value.failed).map(value=>value.path);if(urls.includes(path))platform.previewImage({current:path,urls});},
  onImageError(event) {const id=event.currentTarget.dataset.id,photo=this.data.photos.find(value=>value._id===id);if(!photo)return;if(photo.uploadState && photo.uploadState!=='ready'){this.setData({photos:this.data.photos.map(value=>value._id===id ? {...value,failed:true}:value)});return;}return renewMedia(this,'wish',this.recordId,photo.path,record=>this.setData({photos:this.data.photos.map(value=>record.photos.find(next=>next._id===value._id) || value)}),()=>this.setData({photos:this.data.photos.map(value=>value._id===id ? {...value,failed:true} : value)}));},
  onSave() {
    if (!this.data.canEdit || this._picking || hasUnfinishedPhotos(this)) return;
    const payload = { title: this.data.title, note: this.data.note,mediaIds:this.data.photos.map(value=>value._id), category: this.data.category, kind: this.data.kindIndex === 1 ? 'remembered' : 'mine', visibility: this.data.visibilityIndex === 1 ? 'private' : 'shared' };
    return runAction(this, async (client, ticket) => {
      if (this.originalVisibility === 'private' && payload.visibility === 'shared') {
        const confirmed = await confirmation(platform, '公开这条心愿', '标题、备注和附图将向伴侣公开，确认共同可见吗？');
        if (!confirmed || !current(this, ticket)) return { ok: true, data: null };
        payload.confirmPublic = true;
      }
      return client.call(this.recordId ? 'wish.update' : 'wish.create', { ...payload, id: this.recordId, requestId: this.requestId });
    }, record => { if (record) {this._savedMediaIds=new Set(record.mediaIds);touch(platform);platform.navigateBack({ delta: 1 });} });
  },
  onGoHome() { platform.switchTab({ url: '/pages/index/index' }); }
}; }
module.exports = { createWishEditPage };
