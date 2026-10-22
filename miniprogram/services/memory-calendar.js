const { likeTimeline } = require('./moment-likes.js');
const {markCells}=require('./period-presentation.js');
const { renewMedia } = require('./media-refresh.js');
const { pair } = require('./presentation.js');
const { readingClient, readPages } = require('./read-cache.js');
const { moods } = require('../domain/daily.js');
const { setDockHidden } = require('./dock-visibility.js');
const { today, isValidDate } = require('../domain/calendar.js');
const { createListPage } = require('./journal-pages.js');
const { runAction, current, resultData } = require('./page-state.js');
const { touch, preferences } = require('./feedback.js');
const { timelineRows, dailyMoodRows, latestMoods, galleryRows, galleryIdentity } = require('./journal-presentation.js');
function monthGrid(month, summaries, selected, now = Date.now(), profile = null, members = []) {
  const [year, number] = month.split('-').map(Number), first = new Date(`${month}-01T00:00:00Z`), offset = (first.getUTCDay() + 6) % 7;
  const count = new Date(Date.UTC(year, number, 0)).getUTCDate(), lookup = new Map(summaries.map(value => [value.date, value]));
  return Array.from({ length: Math.ceil((offset + count) / 7) * 7 }, (_, index) => {
    const day = index - offset + 1, date = `${month}-${String(day).padStart(2, '0')}`, summary = lookup.get(date);
    const moods=dailyMoodRows(summary,profile,members);
    return day < 1 || day > count ? { key: `blank-${index}`, blank: true } : { key: date, date, day, selected: date === selected, today: date === today(now), count: summary ? summary.count : 0, symbol: summary ? summary.moodSymbol : '', moods, moodDescription:moods.map(item=>`${item.name}${item.moodLabel}`).join('，') };
  });
}
function createMemoryPage(platform, getApplication) {
  const base = createListPage('memory', platform, getApplication);
  async function query(client, month, date, owner, count=0, section='daily') {
    const period=client.call('period.get',{month}).catch(()=>({ok:false}));
    if(section==='checkins')return {checkinSummaries:resultData(await client.call('checkin.calendar',{month})).days,period:await period};
    const [calendar, daily] = await Promise.all([client.call('moment.calendar', { month }), readPages(client,'moment.list',{date,owner},count)]);
    return { summaries: resultData(calendar).days, daily: resultData(daily),period:await period };
  }
  function render(page, value, month, date, owner) {
    const period=value.period && value.period.ok ? value.period.data:null;
    if(period)page._periodSnapshot=period;
    const mark=cells=>markCells(cells,page._periodSnapshot && page._periodSnapshot.month===month ? page._periodSnapshot:null);
    if(value.checkinSummaries){
      const lookup=new Map(value.checkinSummaries.map(item=>[item.date,item]));
      const cells=monthGrid(month,[],date).map(cell=>{const day=lookup.get(cell.date);return {...cell,habitMine:day ? day.mine : 0,habitPartner:day ? day.partner : 0,count:day ? day.count : 0,moodDescription:day ? `我完成${day.mine}项，对方完成${day.partner}项` : '没有完成记录'};});
      page.setData({month,selectedDate:date,owner,checkinSummaries:value.checkinSummaries,cells:mark(cells),dayMoods:[],dayItems:[],dayCursor:null});return;
    }
    // Older cloud bundles have one combined symbol. Only derive per-person moods
    // from a complete, unfiltered daily page; never assign that symbol to a person.
    const summaries=value.summaries.map(summary=>summary.date===date && (!Array.isArray(summary.moods) || summary.derived) && owner==='all' ? {...summary,moods:latestMoods(value.daily.items),derived:true,partial:!!value.daily.nextCursor} : summary);
    page.setData({ month, selectedDate: date, owner, summaries, cells: mark(monthGrid(month,summaries,date,Date.now(),page.data.profile,page.data.members)), dayMoods:dailyMoodRows(summaries.find(item=>item.date===date),page.data.profile,page.data.members).map(item=>({...item,editable:item.ownerId===page.data.profile._id && date<=today(Date.now())})), dayItems:timelineRows(value.daily.items,page.data.profile,page.data.members), dayCursor:value.daily.nextCursor });
  }
  function change(page, month, date, owner) {
    if (page.data.loading || page.data.busy || page.data.moodSheet || !page.data.space || !isValidDate(date)) return;
    return runAction(page, async client => ({ ok: true, data: await query(readingClient(client), month, date, owner, date===page.data.selectedDate && owner===page.data.owner ? page.data.dayItems.length : 0,page.data.recordSection) }), value => { render(page, value, month, date, owner); touch(platform); });
  }
  return {
    ...base,
    updateTopics: ['moment','memory','checkin','period'],
    getRefreshChildren() {
      const panel=this.data.space && this.data.view==='calendar' && this.data.recordSection==='checkins' && this.selectComponent && this.selectComponent('#checkin-panel');
      return panel ? [panel] : [];
    },
    data: { ...base.data, moods, moodSheet:false, customMoodOpen:false, moodDate:'', myMood:'', myCustomMood:null, view: 'calendar', recordSection:'daily', checkinSummaries:[], month: '', selectedDate: '', owner: 'all', weekdays: ['一','二','三','四','五','六','日'], cells: [], summaries: [], dayItems: [], dayMoods: [], dayCursor: null, galleryTitle:'',galleryPeople:[], ownerOptions: [{id:'all',label:'全部'},{id:'mine',label:'我'},{id:'partner',label:'对方'}] },
    onShow() {
      const requested=getApplication().globalData.memoryCalendarDate,section=getApplication().globalData.memoryCalendarSection;
      delete getApplication().globalData.memoryCalendarSection;
      delete getApplication().globalData.memoryCalendarDate;
      const date = isValidDate(requested) ? requested : this.data.selectedDate || today(Date.now());
      this.setData({ ...(['daily','checkins'].includes(section) ? {recordSection:section} : {}),...(isValidDate(requested) ? {view:'calendar',owner:'all'} : {}),month: date.slice(0,7), selectedDate: date, motionClass: preferences(platform).motion ? '' : 'motion-off' });
      setDockHidden(this,'calendar-mood',this.data.moodSheet);return base.onShow.call(this);
    },
    async onOverviewLoaded(profile, space, ticket) {
      this.setData({...pair(profile,space ? space.members : []),...galleryIdentity(profile,space ? space.members : [])});if(!space)return;
      if(this.data.view==='gallery') {
        const result=resultData(await readPages(ticket.state.client,'memory.list',{},this.data.items.length));
        if(current(this,ticket)){this._galleryLoaded=true;this.setData({items:galleryRows(result.items,profile,space.members),nextCursor:result.nextCursor});}
      } else {
        const value=await query(ticket.state.client,this.data.month,this.data.selectedDate,this.data.owner,this.data.dayItems.length,this.data.recordSection);
        if(current(this,ticket)){this._calendarLoaded=true;render(this,value,this.data.month,this.data.selectedDate,this.data.owner);}
      }
    },
    onHide(){setDockHidden(this,'calendar-mood',false);base.onHide.call(this);},
    onUnload(){setDockHidden(this,'calendar-mood',false);base.onUnload.call(this);},
    onScopeCleared() {this.closeMood(true);this._periodSnapshot=null;this._galleryLoaded=false;this._calendarLoaded=false;this.setData({dayMoods:[],dayItems:[],checkinSummaries:[],galleryTitle:'',galleryPeople:[]});},
    onView(event) {
      const view=event.currentTarget.dataset.view;
      if(!['calendar','gallery'].includes(view) || view===this.data.view || this.data.busy)return;
      this.setData({view,listLoading:view==='gallery' ? !this._galleryLoaded : !this._calendarLoaded});touch(platform);return this.onShow();
    },
    onRecordSection(event) {
      const section=event.currentTarget.dataset.section;
      if(!['daily','checkins'].includes(section) || section===this.data.recordSection || this.data.busy || this.data.loading)return;
      this.setData({recordSection:section,cells:[],dayItems:[],dayMoods:[],dayCursor:null,listLoading:true});touch(platform);return this.onShow();
    },
    onMoodOpen(event){
      if(this.data.busy || this.data.loading || !this.data.profile || event.currentTarget.dataset.owner!==this.data.profile._id || this.data.selectedDate>today(Date.now()))return;
      const mine=this.data.dayMoods.find(item=>item.ownerId===this.data.profile._id);
      this.setData({moodSheet:true,moodDate:this.data.selectedDate,myMood:mine && mine.mood || '',myCustomMood:mine && mine.customMood || null,customMoodOpen:false,error:''});
      setDockHidden(this,'calendar-mood',true);touch(platform);
    },
    closeMood(clear=false){this.setData({moodSheet:false,customMoodOpen:false,...(clear ? {moodDate:'',myMood:'',myCustomMood:null} : {})});setDockHidden(this,'calendar-mood',false);},
    onMoodClose(){if(!this.data.busy)this.closeMood();},
    onCustomMoodOpen(){if(!this.data.busy)this.setData({customMoodOpen:!this.data.customMoodOpen});},
    onMoodPick(event){return this.saveMood({mood:event.currentTarget.dataset.mood});},
    onCustomMoodSave(event){return this.saveMood(event.detail);},
    saveMood(value){
      const date=this.data.moodDate;
      if(!this.data.moodSheet || !isValidDate(date) || date>today(Date.now()))return;
      const month=date.slice(0,7),owner=this.data.owner,count=this.data.dayItems.length;
      return runAction(this,async(client,ticket)=>{
        const saved=await client.call('moment.setMood',{...value,date});
        if(!saved.ok || !current(this,ticket))return saved;
        return {ok:true,data:await query(readingClient(client),month,date,owner,count,'daily')};
      },result=>{render(this,result,month,date,owner);this.closeMood();touch(platform);});
    },
    onCheckinChanged(){return this.onShow();},
    onMonth(event) {
      const step = Number(event.currentTarget.dataset.step); if (![-1,1].includes(step)) return;
      const date = new Date(`${this.data.month}-01T00:00:00Z`); date.setUTCMonth(date.getUTCMonth() + step);
      const month = date.toISOString().slice(0,7); return change(this, month, `${month}-01`, this.data.owner);
    },
    onToday() { const date = today(Date.now()); return change(this, date.slice(0,7), date, this.data.owner); },
    onDay(event) { const date = event.currentTarget.dataset.date; if (date && date !== this.data.selectedDate) return change(this, date.slice(0,7), date, this.data.owner); },
    onOwner(event) { return change(this, this.data.month, this.data.selectedDate, event.currentTarget.dataset.owner); },
    onCreate() { const entry=this.selectComponent && this.selectComponent('#create-entry');if(entry)entry.onOpen(); },
    onPeriod(){platform.navigateTo({url:'/pages/period/index'});},
    onLetters(){platform.navigateTo({url:'/pages/letters/index'});},
    onRevisit(){platform.navigateTo({url:'/pages/revisit/index'});},
    onCreated() { return this.onShow(); },
    onOpen(event) {
      const id=event.currentTarget.dataset.id,viewer=this.selectComponent && this.selectComponent('#gallery-viewer');
      if(!viewer || this.data.busy || this.data.loading)return;
      const open=rect=>viewer.openRecord(id,rect);
      if(platform.createSelectorQuery)platform.createSelectorQuery().in(this).select(`#gallery-${id}`).boundingClientRect(open).exec();else open();
    },
    onGalleryChanged(){return this.onShow();},
    onDayEdit(event) { platform.navigateTo({ url: `/pages/moment-edit/index?id=${encodeURIComponent(event.currentTarget.dataset.id)}` }); },
    onDayOpen(event) { platform.navigateTo({ url: `/pages/moment-detail/index?id=${encodeURIComponent(event.currentTarget.dataset.id)}` }); },
    onDayCherish(event) { return runAction(this, client => client.call('moment.cherish', { id: event.currentTarget.dataset.id }), () => { touch(platform); if (platform.showToast) platform.showToast({ title:'已珍藏到画廊',icon:'success' }); }); },
    onDayMore() { if (!this.data.dayCursor) return; return runAction(this, client => readingClient(client).call('moment.list', { date: this.data.selectedDate, owner: this.data.owner, cursor: this.data.dayCursor }), result => render(this,{summaries:this.data.summaries,daily:{items:this.data.dayItems.concat(result.items),nextCursor:result.nextCursor}},this.data.month,this.data.selectedDate,this.data.owner)); },
    onLoadMore() { if (!this.data.nextCursor) return; return runAction(this, client => readingClient(client).call('memory.list', {cursor:this.data.nextCursor}), result => this.setData({ items: galleryRows(this.data.items.concat(result.items),this.data.profile,this.data.members), nextCursor:result.nextCursor })); },
    onTimelineLike(event) { return likeTimeline(this, event.detail.id, 'dayItems', platform); },
    onTimelineOpen(event) { this.onDayOpen({currentTarget:{dataset:event.detail}}); },
    onTimelineCherish(event) { return this.onDayCherish({currentTarget:{dataset:event.detail}}); },
    onTimelinePreview(event) { this.onDayPreview({currentTarget:{dataset:event.detail}}); },
    onTimelineImageError(event) { return this.onDayImageError({currentTarget:{dataset:event.detail}}); },
    onDayPreview(event) { const item = this.data.dayItems.find(value => value._id === event.currentTarget.dataset.id); if (item && item.photos.length) platform.previewImage({urls:item.photos.map(value=>value.path),current:event.currentTarget.dataset.path}); },
    onDayImageError(event) {
      const id=event.currentTarget.dataset.id;return renewMedia(this,'moment',id,event.currentTarget.dataset.path,fresh=>this.setData({dayItems:timelineRows(this.data.dayItems.map(item=>item._id===id ? fresh:item),this.data.profile,this.data.members)}),()=>this.setData({dayItems:this.data.dayItems.map(item=>item._id===id ? {...item,photoFailed:true}:item)}));
    },
    onGalleryError(event) {
      const id=event.currentTarget.dataset.id,record=this.data.items.find(value=>value._id===id);if(!record)return;
      return renewMedia(this,'memory',id,record.cover && record.cover.path,fresh=>this.setData({items:galleryRows(this.data.items.map(item=>item._id===id ? fresh:item),this.data.profile,this.data.members)}),()=>this.setData({items:this.data.items.map(item=>item._id===id ? {...item,coverFailed:true}:item)}));
    }
  };
}
module.exports = { createMemoryPage, monthGrid };
