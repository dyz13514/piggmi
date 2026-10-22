const {chooseEditorPhotos,hasUnfinishedPhotos,mediaIds}=require('./editor-photo-upload.js');
const { attachUpdates, flushUpdates } = require('./page-updates.js');
const { renewMedia } = require('./media-refresh.js');
const { readPages, readingClient } = require('./read-cache.js');
const { loadOverview, refresh, runAction, hide, current, resultData } = require('./page-state.js');
const { requestId, confirmation } = require('./content-ui.js');
const { moods, activities } = require('../domain/daily.js');
const { touch, preferences } = require('./feedback.js');
const { today } = require('../domain/calendar.js');
const { go, select } = require('./navigation.js');
const { pair, layout, avatar, dateTime } = require('./presentation.js');
const {location:normalizeLocation}=require('../domain/record-location.js');
const { weekday } = require('./editor-date.js');
function commentRows(record, profile, members = []) {
  const comments = record && Array.isArray(record.comments) ? record.comments : [];
  return comments.map(comment => {
    const mine=!!(profile && comment.ownerId===profile._id);
    const author=members.find(value=>value._id===comment.ownerId) || (mine ? profile : {avatarKind:'rabbit'});
    return {...comment,mine,avatarSrc:avatar(author),timeLabel:dateTime(comment.createdAt)};
  });
}
function memoryRows(records) { return records.map((record, index) => ({ ...record, monthLabel: `${record.date.slice(0, 4)}年${record.date.slice(5, 7)}月`, showMonth: index === 0 || records[index - 1].date.slice(0, 7) !== record.date.slice(0, 7) })); }
function base(kind, platform, getApplication) {
  return {
    updateTopics: [kind],
    data: { loading: false, busy: false, error: '', profile: null, space: null, members: [], isMemory: kind === 'memory', headerUser: null, partner: null, navTop: 48, navHeight: 32, motionClass: '' },
    getApplication,
    onPullDownRefresh() { return refresh(this); },
    getPlatform() { return platform; },
    onHide() { hide(this); }, onUnload() { hide(this); },
    onRetry() { this._forceRefresh=true;return this.onShow(); },
    onOpenLocation(){
      const value=this.data.record && this.data.record.location;
      if(!value || !Number.isFinite(value.latitude) || !Number.isFinite(value.longitude))return;
      if(!platform.openLocation){this.setData({error:'当前环境无法打开地图，请在微信中查看。'});return;}
      platform.openLocation({...value,scale:16,fail:()=>{if(this._visible)this.setData({error:'地图没有打开，请重试。'});}});
    },
    onGoHome() { go(platform, '/pages/index/index'); },
    onPreview(event) {
      const photos = this.data.photos || (this.data.record && this.data.record.photos) || [];
      const urls = photos.filter(value => !value.failed).map(value => value.path);
      const currentPath = event.currentTarget.dataset.path;
      if (!urls.includes(currentPath)) return;
      platform.previewImage({ urls, current: currentPath, fail: () => { if (this._visible) this.setData({ error: '照片预览失败，请重新打开或检查本地文件。' }); } });
    },
    onImageError(event) {
      const id=event.currentTarget.dataset.id;
      const fallback=()=>{
        if(this.data.photos)this.setData({photos:this.data.photos.map(value=>value._id===id ? {...value,failed:true}:value)});
        else if(this.data.record)this.setData({record:{...this.data.record,photos:this.data.record.photos.map(value=>value._id===id ? {...value,failed:true}:value)}});
        else if(this.data.items)this.setData({items:this.data.items.map(record=>({...record,photos:record.photos.map(value=>value._id===id ? {...value,failed:true}:value)}))});
      };
      const record=this.data.record || (this.data.items && this.data.items.find(value=>value.photos.some(photo=>photo._id===id)));
      const recordId=record ? record._id : this.recordId;
      const photos=this.data.photos || (record && record.photos) || [],photo=photos.find(value=>value._id===id);
      if(photo && photo.uploadState && photo.uploadState!=='ready'){fallback();return;}
      return renewMedia(this,kind,recordId,photo && photo.path,fresh=>{
        if(this.data.photos)this.setData({photos:this.data.photos.map(value=>{const updated=fresh.photos.find(photo=>photo._id===value._id);return updated ? {...value,path:updated.path,failed:false}:value;})});
        else if(this.data.record)this.setData({record:fresh});
        else this.setData({items:this.data.items.map(value=>value._id===fresh._id ? fresh:value)});
      },fallback);
    }
  };
}
function createListPage(kind, platform, getApplication) {
  return {
    ...base(kind, platform, getApplication),
    data: { ...base(kind, platform, getApplication).data, items: [], nextCursor: null },
    onShow() { if (kind === 'memory') select(this, 2); this.setData(layout(platform)); return loadOverview(this); },
    async onOverviewLoaded(profile, space, ticket) {
      this.setData(pair(profile, space ? space.members : []));
      if (!space) return;
      const result = resultData(await readPages(ticket.state.client,`${kind}.list`,{},this.data.items.length));
      if (current(this, ticket)) this.setData({ items: kind === 'memory' ? memoryRows(result.items) : result.items, nextCursor: result.nextCursor });
    },
    onLoadMore() {
      if (!this.data.nextCursor) return;
      return runAction(this, client => readingClient(client).call(`${kind}.list`, { cursor: this.data.nextCursor }), result => { const items = this.data.items.concat(result.items); this.setData({ items: kind === 'memory' ? memoryRows(items) : items, nextCursor: result.nextCursor }); });
    },
    onCreate() { touch(platform); platform.navigateTo({ url: `/pages/${kind}-edit/index` }); },
    onOpen(event) { platform.navigateTo({ url: `/pages/${kind}-detail/index?id=${encodeURIComponent(event.currentTarget.dataset.id)}` }); }
  };
}
function createDetailPage(kind, platform, getApplication) {
  return {
    ...base(kind, platform, getApplication),
    data: { ...base(kind, platform, getApplication).data, record: null, canManage: false, liked: false, commentDraft: '', commentCanSend: false, commentRows: [] },
    onLoad(options) { this.recordId = options.id || ''; },
    onShow() { return loadOverview(this); },
    async onOverviewLoaded(profile, space, ticket) {
      if (!space) return;
      const record = resultData(await ticket.state.client.call(`${kind}.get`, { id: this.recordId }));
      if (current(this, ticket)) this.setData({ record, liked: (record.likedBy || []).includes(profile._id), canManage: record.ownerId === profile._id, commentRows: commentRows(record, profile, this.data.members) });
    },
    onLike() {
      if (kind !== 'moment' || !this.data.record || !this.data.profile) return;
      const liked = !(this.data.record.likedBy || []).includes(this.data.profile._id);
      return runAction(this, client => client.call('moment.like', { id: this.recordId, liked }), record => {
        touch(platform);
        this.setData({ record, liked: (record.likedBy || []).includes(this.data.profile._id), commentRows: commentRows(record, this.data.profile, this.data.members) });
      });
    },
    onCommentInput(event) { const text=event.detail.value;this.setData({ commentDraft:text,commentCanSend:!!text.trim() }); },
    onCommentSend() {
      if (kind !== 'moment' || !this.data.record || this.data.busy || !this.data.commentDraft.trim()) return;
      return runAction(this, client => client.call('moment.comment', { id: this.recordId, text: this.data.commentDraft }), record => { touch(platform); this.setData({ record, liked: (record.likedBy || []).includes(this.data.profile._id), commentDraft: '', commentCanSend:false, commentRows: commentRows(record, this.data.profile, this.data.members) }); });
    },
    onCommentDelete(event) {
      if (kind !== 'moment' || !this.data.record) return;
      const commentId = event.currentTarget.dataset.id;
      return runAction(this, client => client.call('moment.commentRemove', { id: this.recordId, commentId }), record => { touch(platform); this.setData({ record, liked: (record.likedBy || []).includes(this.data.profile._id), commentRows: commentRows(record, this.data.profile, this.data.members) }); });
    },
    onEdit() { if (this.data.canManage) platform.navigateTo({ url: `/pages/${kind}-edit/index?id=${encodeURIComponent(this.recordId)}` }); },
    onCherish() {
      if (kind !== 'moment' || !this.data.record) return;
      return runAction(this, client => client.call('moment.cherish', { id: this.recordId }), record => platform.navigateTo({ url: `/pages/memory-detail/index?id=${encodeURIComponent(record._id)}` }));
    },
    onDelete() {
      if (!this.data.canManage) return;
      return runAction(this, async (client, ticket) => {
        const confirmed = await confirmation(platform, kind === 'memory' ? '删除回忆' : '删除分享', kind === 'memory' ? '这条回忆将不再显示，原分享仍保留。' : '这条分享将不再显示，已经珍藏的回忆仍保留。');
        return confirmed && current(this, ticket) ? client.call(`${kind}.delete`, { id: this.recordId }) : { ok: true, data: null };
      }, value => { if (value) platform.navigateBack({ delta: 1 }); });
    },
    onOpenList() { if (kind === 'memory') go(platform, '/pages/memories/index'); else platform.redirectTo({ url: '/pages/moments/index' }); }
  };
}
function createEditPage(kind, platform, getApplication) {
  const shared = base(kind, platform, getApplication);
  return {
    ...shared,
    data: { ...shared.data, editing: false, canEdit: false, location:null,locationName:'',locationAddress:'', title: '', date: '', text: '', photos: [], mood: '', activity: '', moods, activities, coverMediaId: '' },
    onLoad(options) { this.recordId = options.id || ''; this.initialDate = options.date || ''; this.meetingId=options.meetingId || ''; this._disposed = false; },
    onShow() {
      const state = this.getApplication().globalData;
      this._visible = true;
      if (this._picking && state.session && this.draftUserId === state.session.currentUserId()) { this.setData({ busy: true }); attachUpdates(this,state,()=>loadOverview(this)); return; }
      if (state.session && this.draftUserId && this.draftUserId !== state.session.currentUserId()) {
        if (state.photos) state.photos.discard(mediaIds(this.data.photos.filter(value=>!this._savedMediaIds || !this._savedMediaIds.has(value._id)))).catch(() => {});
        this.draftKey = null; this.setData({ location:null,locationName:'',locationAddress:'',title: '', date: '', text: '', photos: [], mood: '', activity: '', moods, activities, coverMediaId: '', canEdit: false });
      }
      this.setData({ editing: !!this.recordId, canEdit: false, motionClass: preferences(platform).motion ? '' : 'motion-off' }); return loadOverview(this);
    },
    onUnload() {
      this._disposed = true; hide(this);
      const state = this.getApplication().globalData;
      if (state.photos) state.photos.discard(mediaIds(this.data.photos.filter(value=>!this._savedMediaIds || !this._savedMediaIds.has(value._id)))).catch(() => {});
    },
    async onOverviewLoaded(profile, space, ticket) {
      if (!space) return;
      const key = `${profile._id}/${this.recordId}`;
      if (this.draftKey === key) { this.setData({ canEdit: true,recordWeekday:weekday(this.data.date) }); return; }
      this.draftUserId = profile._id; this.requestId = requestId();
      this.setData({ location:null,locationName:'',locationAddress:'',title: '', text: '', date: this.initialDate || today(Date.now()), photos: [], mood: '', activity: '', coverMediaId: '' });
      if (this.recordId) {
        const record = resultData(await ticket.state.client.call(`${kind}.get`, { id: this.recordId }));
        if (!current(this, ticket)) return;
        if (record.ownerId !== profile._id) throw Error('只有创建者可以编辑这条记录。');
        this.setData({ location:record.location || null,locationName:record.location && record.location.name || '',locationAddress:record.location && record.location.address || '',title: record.title || '', text: record.text, date: record.recordDate || record.date || today(record.createdAt), photos: record.photos, mood: record.mood || '', activity: record.activity || '', coverMediaId: record.coverMediaId || '' });
      }
      if(kind==='memory' && this.meetingId && !this.recordId){const meeting=resultData(await ticket.state.client.call('meeting.get',{id:this.meetingId}));if(!current(this,ticket))return;this.setData({title:meeting.title,date:meeting.targetDate,text:meeting.items.filter(i=>i.done && !i.unavailable).map(i=>'✓ '+i.title).join('\n')});}
      this._savedMediaIds=new Set(this.data.photos.map(value=>value._id));
      this.draftKey = key; this.setData({ canEdit: true,recordWeekday:weekday(this.data.date) });
    },
    onMood(event) { const mood=event.currentTarget.dataset.mood;if (!this.data.busy && moods.some(item=>item.id===mood)) { this.setData({ mood: this.data.mood === mood ? '' : mood }); touch(platform); } },
    onActivity(event) { if (!this.data.busy) this.setData({ activity: event.detail.value }); },
    onActivityPreset(event) { const activity=event.currentTarget.dataset.activity;if (!this.data.busy && activities.includes(activity)) { this.setData({ activity: this.data.activity === activity ? '' : activity }); touch(platform); } },
    onCover(event) { const id=event.currentTarget.dataset.id;if (!this.data.busy && (this.data.coverMediaId || (this.data.photos[0] && this.data.photos[0]._id))!==id && this.data.photos.some(value => value._id === id)) {this.setData({ coverMediaId: id });touch(platform);} },
    onMovePhoto(event) {
      if (this.data.busy) return;
      const step=Number(event.currentTarget.dataset.step);if(![-1,1].includes(step))return;
      const photos = this.data.photos.slice(), index = photos.findIndex(value => value._id === event.currentTarget.dataset.id), target = index + step;
      if (index < 0 || target < 0 || target >= photos.length) return;
      [photos[index], photos[target]] = [photos[target], photos[index]]; this.setData({ photos }); touch(platform);
    },
    onLocationName(event){this.setData({locationName:event.detail.value});},
    onLocationAddress(event){this.setData({locationAddress:event.detail.value});},
    onClearLocation(){if(!this.data.busy)this.setData({location:null,locationName:'',locationAddress:''});},
    async onChooseLocation(){
      if(this.data.busy || this.data.loading || !this.data.canEdit || this._picking)return;
      if(!platform.chooseLocation){this.setData({error:'当前环境不支持地图选点，可以先手动填写地点。'});return;}
      const state=this.getApplication().globalData,userId=state.session.currentUserId(),scope=this._loadedScope,version=state.session.version ? state.session.version():0;
      const active=()=>!this._disposed && this.draftUserId===userId && state.session.currentUserId()===userId && (!state.session.version || state.session.version()===version) && this._loadedScope===scope;
      this._picking=true;this.setData({busy:true,error:''});
      try{
        if(platform.requirePrivacyAuthorize)await new Promise((resolve,reject)=>platform.requirePrivacyAuthorize({success:resolve,fail:reject}));
        if(!active())return;
        const point=this.data.location,options=point && Number.isFinite(point.latitude) ? {latitude:point.latitude,longitude:point.longitude} : {};
        const value=await new Promise((resolve,reject)=>platform.chooseLocation({...options,success:resolve,fail:reject}));
        if(active()){const location=normalizeLocation({...value,name:value.name || '选定的位置'});this.setData({location,locationName:location && location.name || '',locationAddress:location && location.address || ''});touch(platform);}
      }catch(error){if(active() && !/cancel/i.test(error.errMsg || ''))this.setData({error:'地图选点暂不可用，请确认微信已开放选点接口；也可以手动填写地点。'});}
      finally{this._picking=false;if(active()){this.setData({busy:false});flushUpdates(this);}}
    },
    onTitleInput(event) { this.setData({ title: event.detail.value }); },
    onTextInput(event) { this.setData({ text: event.detail.value }); },
    onDateChange(event) { if(!this.data.busy && this.data.date!==event.detail.value){this.setData({ date: event.detail.value,recordWeekday:weekday(event.detail.value) });touch(platform);} },
    async onAddPhotos(event) {
      const retryId=event && event.currentTarget && event.currentTarget.dataset.retry;
      if (!this.data.canEdit || this.data.loading || this.data.busy || this._picking || (!retryId && this.data.photos.length >= 9)) return;
      const state = this.getApplication().globalData, userId = state.session.currentUserId(), version=state.session.version ? state.session.version() : 0;
      const active = () => !this._disposed && this.draftUserId === userId && state.session.currentUserId() === userId && (!state.session.version || state.session.version()===version);
      this._picking = true; this.setData({ busy: true, error: '' });
      try {
        const photos = await chooseEditorPhotos(this,state,9-this.data.photos.length,active,retryId);
        if (active() && photos.length) touch(platform);
      } catch (error) { if (active()) this.setData({ error: error.message }); }
      finally { this._picking = false; if (active()) {this.setData({ busy: false });flushUpdates(this);} }
    },
    onRemovePhoto(event) {
      if (this.data.busy || !this.data.canEdit) return;
      const id = event.currentTarget.dataset.id;
      const removed=this.data.photos.filter(value=>value._id===id);
      const photos = this.data.photos.filter(value => value._id !== id); this.setData({ photos, coverMediaId: this.data.coverMediaId === id ? (photos[0] ? photos[0]._id : '') : this.data.coverMediaId });
      this.getApplication().globalData.photos.discard(mediaIds(removed)).catch(error => { if (this._visible) this.setData({ error: error.message }); });
    },
    onSave() {
      if (!this.data.canEdit || this._picking || hasUnfinishedPhotos(this)) return;
      const location=normalizeLocation({...this.data.location,name:this.data.locationName,address:this.data.locationAddress});
      const payload = { location,title: this.data.title, date: this.data.date, text: this.data.text, mood: this.data.mood, activity: this.data.activity, recordDate: this.data.date, coverMediaId: this.data.coverMediaId || (this.data.photos[0] ? this.data.photos[0]._id : ''), mediaIds: this.data.photos.map(value => value._id), id: this.recordId, requestId: this.requestId };
      return runAction(this, client => client.call(`${kind}.${this.recordId ? 'update' : 'create'}`, payload), record => { this._savedMediaIds=new Set(record.mediaIds);touch(platform); platform.navigateBack({ delta: 1 }); });
    }
  };
}
module.exports = { createListPage, createDetailPage, createEditPage };
