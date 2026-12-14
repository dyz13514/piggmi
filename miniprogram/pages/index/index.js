const { likeTimeline } = require('../../services/moment-likes.js');
const homeLayout=require('../../services/home-layout.js');
const {personView}=require('../../services/period-presentation.js');
const { touch } = require('../../services/feedback.js');
const { renewMedia } = require('../../services/media-refresh.js');
const { readingClient, readPages } = require('../../services/read-cache.js');
const invites = require('../../services/invite-state.js');
const { loadOverview, refresh, runAction, hide, current, resultData } = require('../../services/page-state.js');
const { go, select } = require('../../services/navigation.js');
const { pair, layout } = require('../../services/presentation.js');
const { timelineRows } = require('../../services/journal-presentation.js');
const { moods } = require('../../domain/daily.js');
const { today } = require('../../domain/calendar.js');
const { festivalOn, upcomingFestival } = require('../../services/festivals.js');
const widgets = require('../../services/home-widgets.js');
const { subscribe } = require('../../services/cloud-interactions.js');
const { stopInteractionMotion } = require('../../services/interaction-moments.js');
const { setDockHidden } = require('../../services/dock-visibility.js');
Page({
  allowGuest:true,
  updateTopics: ['moment','countdown','letter','period'],
  data: { moreMenuOpen:false, layoutSheet:false,layoutError:'',moduleOrder:homeLayout.positions(homeLayout.DEFAULT_ORDER),moduleVisible:homeLayout.visibility([]),layoutRows:homeLayout.rows(homeLayout.DEFAULT_ORDER),periodCards:[],periodError:'',letterReady:0,...widgets.data, homeSection:'daily', moods, festival: '', festivalHint:'', weatherSheet: false, moodSheet: false, customMoodOpen:false, myCustomMood:null, partnerCustomMood:null, myMood: '', myMoodLabel: '', partnerMood: '', partnerMoodLabel: '', interactionError: '', loading: false, busy: false, error: '', profile: null, space: null, members: [], items: [], nextCursor: null, timelineDate: '', headerUser: null, partner: null, navTop: 48, navHeight: 32 },
  onPullDownRefresh() { return refresh(this); },
  getRefreshChildren() {
    if(!this.selectComponent || !this.data.space)return [];
    const selectors=['#weather-card',...(this.data.homeSection==='checkins' ? ['#checkin-panel'] : [])];
    return selectors.map(selector=>this.selectComponent(selector)).filter(Boolean);
  },
  getApplication() { return getApp(); },
  getPlatform() { return wx; },
  ...widgets.methods,
  onShow() {
    if(this._interactionStop) this._interactionStop();select(this,0);
    const date=today(Date.now()), changed=this.data.timelineDate && this.data.timelineDate!==date;
    const festival = festivalOn(date), nextFestival = festival ? null : upcomingFestival(date);
    const festivalHint = nextFestival ? `还有 ${nextFestival.days} 天 · ${nextFestival.label}` : '';
    this.setData({...layout(wx),interactionError:'',timelineDate:date,festival,festivalHint,...(changed ? {items:[],nextCursor:null} : {})});
    if(typeof setTimeout==='function') {
      if(this._midnightTimer)clearTimeout(this._midnightTimer);
      const remaining=86400000-((Date.now()+8*3600000)%86400000);
      this._midnightTimer=setTimeout(()=>{if(this._visible)return this.onShow();},remaining+50);
      if(this._midnightTimer && this._midnightTimer.unref)this._midnightTimer.unref();
    }
    this.onWeatherSheet({detail:{open:this.data.weatherSheet}});return loadOverview(this);
  },
  async onOverviewLoaded(profile, space, ticket) {
    this.loadHomeLayout(profile);
    this.setData(pair(profile, space ? space.members : []));
    if (!space) { if (invites.pending(getApp(),wx)) wx.navigateTo({url:'/pages/join/index'}); return; }
    const client = ticket.state.client;
    const date = this.data.timelineDate;
    const apply = async (request, render) => {
      const response = await request;
      if (current(this, ticket)) render(response);
    };
    const results = await Promise.allSettled([
      widgets.loadCountdowns(this, client, ticket),
      apply(readPages(client, 'moment.list', {date}, this.data.items.length), response => {
        const result = resultData(response);
        const checkins = result.items.filter(item => item.checkin);
        const mine = checkins.find(item => item.ownerId === profile._id);
        const partner = checkins.find(item => item.ownerId !== profile._id);
        this.setData({items:timelineRows(result.items, profile, space.members), nextCursor:result.nextCursor,
          myMood:mine?.mood || '', myMoodLabel:mine?.moodLabel || '', myCustomMood:mine?.customMood || null,
          partnerMood:partner?.mood || '', partnerMoodLabel:partner?.moodLabel || '', partnerCustomMood:partner?.customMood || null});
      }),
      apply(client.call('interaction.list'), response => {
        this.setData(widgets.received(resultData(response)));
        subscribe(this, ticket.state);
      }),
      apply(client.call('letter.summary', {}), response => {
        this.setData({letterReady:response.ok ? response.data.ready : 0});
      }),
      apply(client.call('period.get', {month:date.slice(0,7)}), response => {
        const cards = response.ok ? response.data.people.filter(p => p.enabled).map(p =>
          personView({...p,
            nickname:(space.members.find(m => m._id === p.ownerId) || {}).nickname || p.nickname}, profile)) : [];
        this.setData({periodCards:cards, periodError:response.ok ? '' : '经期提示暂不可用，点此重试'});
      })
    ]);
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  },
  onHide() { this.onCloseMoreMenu();if(this._midnightTimer)clearTimeout(this._midnightTimer);stopInteractionMotion(this);hide(this); }, onUnload() { this.onHide(); },
  onScopeCleared() {this._layoutScope=null;this._homeOrder=null;this._homeHidden=null;this._layoutDraft=null;this._layoutHiddenDraft=null;this.setData({moreMenuOpen:false,layoutSheet:false,layoutError:'',moduleOrder:homeLayout.positions(homeLayout.DEFAULT_ORDER),moduleVisible:homeLayout.visibility([]),layoutRows:homeLayout.rows(homeLayout.DEFAULT_ORDER)});this.setData({periodCards:[],periodError:'',letterReady:0});stopInteractionMotion(this);this.setData({interactionPending:null,lastCaughtKind:'',interactionMessage:'',interactionDirection:'outbound',moodSheet:false,customMoodOpen:false,myMood:'',myMoodLabel:'',myCustomMood:null,partnerMood:'',partnerMoodLabel:'',partnerCustomMood:null});this.syncTabBar();},
  onWeatherSheet(event) { const open=!!(event && event.detail && event.detail.open);if(this.data.weatherSheet!==open)this.setData({weatherSheet:open});this.syncTabBar(); },
  onMoodSheet(event) { const open=!!(event && event.detail && event.detail.open);if(this.data.moodSheet!==open)this.setData({moodSheet:open});this.syncTabBar(); },
  syncTabBar() {setDockHidden(this,'home-sheets',!!(this.data.weatherSheet || this.data.countdownSheet || this.data.moodSheet || this.data.layoutSheet));},
  loadHomeLayout(profile){
    const state=getApp().globalData,scope=JSON.stringify([profile._id,state.env || state.dataMode]);
    if(this._layoutScope===scope)return;
    const saved=homeLayout.loadSettings(wx,profile._id,state.env || state.dataMode);
    this._layoutScope=scope;this._homeOrder=saved.order;this._homeHidden=saved.hidden;this._layoutDraft=null;this._layoutHiddenDraft=null;
    this.setData({layoutSheet:false,layoutError:'',moduleOrder:homeLayout.positions(this._homeOrder),moduleVisible:homeLayout.visibility(this._homeHidden),layoutRows:homeLayout.rows(this._homeOrder,this._homeHidden)});this.syncTabBar();
  },
  onToggleMoreMenu() {
    if (this.data.busy || this.data.loading || !this.data.space) return;
    this.setData({ moreMenuOpen: !this.data.moreMenuOpen });
    touch(wx);
  },
  onCloseMoreMenu() { if (this.data.moreMenuOpen) this.setData({ moreMenuOpen: false }); },
  onLayoutOpen(){if(this.data.busy || this.data.loading || !this.data.profile || !this.data.space)return;this.onCloseMoreMenu();this._layoutDraft=(this._homeOrder || homeLayout.DEFAULT_ORDER).slice();this._layoutHiddenDraft=(this._homeHidden || []).slice();this.setData({layoutSheet:true,layoutError:'',layoutRows:homeLayout.rows(this._layoutDraft,this._layoutHiddenDraft)});touch(wx);this.syncTabBar();},
  onLayoutClose(){this._layoutDraft=null;this._layoutHiddenDraft=null;this.setData({layoutSheet:false,layoutError:''});this.syncTabBar();},
  onLayoutMove(e){if(!this.data.layoutSheet || !this._layoutDraft)return;const {id,step}=e.currentTarget.dataset,next=homeLayout.move(this._layoutDraft,id,Number(step));if(next.join()===this._layoutDraft.join())return;this._layoutDraft=next;this.setData({layoutRows:homeLayout.rows(next,this._layoutHiddenDraft),layoutError:''});touch(wx);},
  onLayoutToggle(e){
    if(!this.data.layoutSheet || !this._layoutDraft || !this._layoutHiddenDraft)return;
    const id=e.currentTarget.dataset.id,visible=e.detail.value;
    if(!homeLayout.DEFAULT_ORDER.includes(id) || typeof visible!=='boolean')return;
    this._layoutHiddenDraft=visible ? this._layoutHiddenDraft.filter(value=>value!==id):homeLayout.normalizeHidden([...this._layoutHiddenDraft,id]);
    this.setData({layoutRows:homeLayout.rows(this._layoutDraft,this._layoutHiddenDraft),layoutError:''});touch(wx);
  },
  onLayoutReset(){if(!this.data.layoutSheet)return;this._layoutDraft=homeLayout.DEFAULT_ORDER.slice();this._layoutHiddenDraft=[];this.setData({layoutRows:homeLayout.rows(this._layoutDraft,this._layoutHiddenDraft),layoutError:''});},
  onLayoutSave(){if(!this.data.layoutSheet || !this._layoutDraft || !this.data.profile)return;const state=getApp().globalData;if(state.session.currentUserId()!==this.data.profile._id){this.onLayoutClose();return;}
    try{const saved=homeLayout.saveSettings(wx,this.data.profile._id,state.env || state.dataMode,{order:this._layoutDraft,hidden:this._layoutHiddenDraft});this._homeOrder=saved.order;this._homeHidden=saved.hidden;this.setData({moduleOrder:homeLayout.positions(saved.order),moduleVisible:homeLayout.visibility(saved.hidden)});this.onLayoutClose();touch(wx);if(wx.showToast)wx.showToast({title:'首页设置已保存',icon:'success'});}
    catch(error){this.setData({layoutError:error.message});}
  },
  onMoodOpen() { if(this.data.busy || this.data.loading || !this.data.space)return;touch(wx); this.setData({ moodSheet: true }); this.syncTabBar(); },
  onCustomMoodOpen() { if (!this.data.busy) this.setData({ customMoodOpen:!this.data.customMoodOpen }); },
  onCustomMoodSave(event) { return this.saveMood(event.detail); },
  saveMood(value) {
    return runAction(this, client => client.call('moment.setMood', value), () => { this.setData({ moodSheet:false, customMoodOpen:false }); this.syncTabBar(); touch(wx); return loadOverview(this); });
  },
  onMoodPick(event) {
    const mood = event.currentTarget.dataset.mood;
    if (!moods.some(item => item.id === mood) || this.data.busy) return;
    return this.saveMood({ mood });
  },
  onPeriod(e){wx.navigateTo({url:'/pages/period/index?owner='+encodeURIComponent(e.currentTarget.dataset.owner || '')});},
  onMeeting(e){wx.navigateTo({url:'/pages/meeting/index?id='+encodeURIComponent(e.currentTarget.dataset.id)});},
  onLetters(){this.onCloseMoreMenu();wx.navigateTo({url:'/pages/letters/index'});},
  onOpenMe() { wx.navigateTo({ url: '/pages/me/index' }); },
  onOpenRelationship() { wx.navigateTo({ url: '/pages/relationship/index' }); },
  onOpenWishes() { go(wx, '/pages/wishes/index'); },
  onOpenCountdowns() { this.onCloseMoreMenu();wx.navigateTo({ url: '/pages/countdowns/index' }); },
  onOpenMoments() { wx.navigateTo({ url: '/pages/moments/index' }); },
  onOpenMemories() { go(wx, '/pages/memories/index'); },
  onHomeSection(event) {const value=event.currentTarget.dataset.section;if(!['daily','checkins'].includes(value) || value===this.data.homeSection)return;this.setData({homeSection:value});touch(wx);},
  onOpenCalendar() { getApp().globalData.memoryCalendarSection=this.data.homeSection;getApp().globalData.memoryCalendarDate=this.data.timelineDate;go(wx, '/pages/memories/index'); },
  onCreateMoment() { const entry=this.selectComponent('#create-entry');if(entry)entry.onOpen(); },
  onCreated() { return this.onShow(); },
  onOpenMoment(event) { wx.navigateTo({ url: `/pages/moment-detail/index?id=${encodeURIComponent(event.currentTarget.dataset.id)}` }); },
  onTimelineLike(event) { return likeTimeline(this, event.detail.id, 'items', wx); },
  onTimelineOpen(event) { this.onOpenMoment({currentTarget:{dataset:event.detail}}); },
  onTimelinePreview(event) { const item=this.data.items.find(value=>value._id===event.detail.id);if(item && item.photos.some(photo=>photo.path===event.detail.path))wx.previewImage({urls:item.photos.map(photo=>photo.path),current:event.detail.path}); },
  onImageError(event) { const data=event.detail && event.detail.id ? event.detail : event.currentTarget.dataset,id=data.id,record=this.data.items.find(value=>value._id===id);if(!record)return;return renewMedia(this,'moment',id,data.path || (record.photos[0] && record.photos[0].path),fresh=>this.setData({items:this.data.items.map(value=>value._id===id ? {...value,photos:fresh.photos,photoFailed:false}:value)}),()=>this.setData({items:this.data.items.map(value=>value._id===id ? {...value,photoFailed:true}:value)})); },
  onLoadMore() { if(this.data.timelineDate!==today(Date.now()))return this.onShow();if (this.data.nextCursor) return runAction(this, client => readingClient(client).call('moment.list', { date:this.data.timelineDate,cursor: this.data.nextCursor }), result => this.setData({items: timelineRows(this.data.items.concat(result.items),this.data.profile,this.data.members), nextCursor: result.nextCursor })); },
  onJoinSpace() { wx.navigateTo({ url: '/pages/join/index' }); },
  onRetry() { this._forceRefresh=true;return this.onShow(); },
  onCreateSpace() { return runAction(this, client => client.call('space.create'), () => loadOverview(this)); }
});
