const {loadOverview,refresh,runAction,hide,current,resultData}=require('./page-state.js');
const {requestId}=require('./content-ui.js');
const {today}=require('../domain/calendar.js');
const {attachUpdates,flushUpdates}=require('./page-updates.js');
const {chooseLetterPhotos}=require('./letter-photos.js');
function base(platform,application){return {
 data:{loading:false,busy:false,error:'',refreshError:'',profile:null,space:null,members:[],record:null,items:[],photos:[]},
 getApplication:application,getPlatform:()=>platform,
 onShow(){this._visible=true;if(this._picking){this.setData({busy:true});attachUpdates(this,application().globalData,()=>loadOverview(this));return;}return loadOverview(this);},
 onPullDownRefresh(){return refresh(this);},onRetry(){return loadOverview(this,{force:true});},
 onHide(){hide(this);},onUnload(){this._disposed=true;hide(this);},
 onScopeCleared(){this._draftScope=null;this._seen=[];this.setData({record:null,items:[],photos:[],title:'',text:'',input:'',wePage:{}});},
 onPreview(e){const photos=this.data.photos.length ? this.data.photos : this.data.record && this.data.record.photos || [];platform.previewImage({urls:photos.map(p=>p.path),current:e.currentTarget.dataset.path});},
 onImageError(){this.setData({error:'照片读取失败，请下拉刷新或重新打开。'});},
 };}
function coupleEdit(platform,application){const b=base(platform,application);return {...b,
 data:{...b.data,wePage:{},fields:[{key:'title',label:'封面标题',max:20},{key:'caption',label:'封面文案',max:100},{key:'memoTitle',label:'留言标题',max:24},{key:'memo',label:'留言内容',max:120},{key:'footer',label:'底部小字',max:50}]},
 onOverviewLoaded(profile,space){if(!space)return;const key=JSON.stringify([profile._id,space._id,space.relationId]);if(key===this._draftScope)return;this._draftScope=key;this._original=space.wePage || {};this._relationId=space.relationId || null;const images=application().globalData.presentationImages,wePage={...this._original};if(images){images.scope(profile,space);if(wePage.coverMediaId)wePage.coverPath=images.path('cover:'+wePage.coverMediaId,wePage.coverPath);}this.setData({wePage});},
 onInput(e){this.setData({wePage:{...this.data.wePage,[e.currentTarget.dataset.key]:e.detail.value}});},
 async onChoose(event){if(this.data.busy || this.data.loading)return;const state=application().globalData,scope=this._draftScope,user=state.session.currentUserId(),version=state.session.version ? state.session.version():0;
 const active=()=>!this._disposed && this._draftScope===scope && state.session.currentUserId()===user && (!state.session.version || version===state.session.version());
 this._picking=true;this.setData({busy:true,error:''});try{const files=event && event.currentTarget.dataset.existing && this.data.wePage.coverPath ? [{tempFilePath:this.data.wePage.coverPath}] : undefined;const photos=await state.photos.choose(1,active,{files,transform:file=>this.selectComponent('#cover-cropper').request(file.tempFilePath,active)});if(active() && photos.length)this.setData({wePage:{...this.data.wePage,coverMediaId:photos[0]._id,coverPath:photos[0].previewPath || photos[0].path},photos:this.data.photos.concat(photos)});}catch(e){if(active())this.setData({error:e.message});}finally{this._picking=false;if(active()){this.setData({busy:false});flushUpdates(this);}}},
 onRemove(){this.setData({wePage:{...this.data.wePage,coverMediaId:'',coverPath:''}});},
 onSave(){if(this._picking)return;const patch={};for(const key of ['title','caption','memoTitle','memo','footer','coverMediaId'])if((this.data.wePage[key] || '')!==(this._original[key] || ''))patch[key]=this.data.wePage[key] || '';
 if(!Object.keys(patch).length){platform.navigateBack({delta:1});return;}
 return runAction(this,client=>client.call('space.cover',{patch,relationId:this._relationId}),value=>{this._savedCoverId=value.coverMediaId;const state=application().globalData,images=state.presentationImages;if(images && value.coverMediaId){images.scope(this.data.profile,this.data.space);const photo=this.data.photos.find(p=>p._id===value.coverMediaId);images.warm('cover:'+value.coverMediaId,photo && (photo.previewPath || photo.path) || value.coverPath);}if(platform.showToast)platform.showToast({title:'已保存',icon:'success'});platform.navigateBack({delta:1});});},
 onUnload(){b.onUnload.call(this);const photos=application().globalData.photos;if(photos)photos.discard(this.data.photos.filter(p=>p._id!==this._savedCoverId).map(p=>p._id)).catch(()=>{});}
 };}
function meeting(platform,application){const b=base(platform,application);return {...b,updateTopics:['countdown','wish'],data:{...b.data,input:'',wishes:[],wishCursor:null,editingItem:''},
 onLoad(options){this.id=options.id || '';this.request=requestId();},
 async onOverviewLoaded(p,s,t){if(!s)return;const [record,wishes]=await Promise.all([t.state.client.call('meeting.get',{id:this.id}),t.state.client.call('wish.list',{visibility:'shared'})]);if(current(this,t))this.setData({record:resultData(record),wishes:resultData(wishes).items,wishCursor:resultData(wishes).nextCursor});},
 onInput(e){this.setData({input:e.detail.value});},
 onAdd(e){const wishId=e.currentTarget.dataset.wish || '';return runAction(this,client=>client.call(this.data.editingItem ? 'meeting.update':'meeting.add',{id:this.id,title:this.data.input,wishId,itemId:this.data.editingItem,requestId:this.request}),record=>{this.request=requestId();this.setData({record,input:'',editingItem:''});});},
 onCheck(e){return runAction(this,client=>client.call('meeting.check',{id:this.id,itemId:e.currentTarget.dataset.id,done:!e.currentTarget.dataset.done}),record=>this.setData({record}));},
 onEdit(e){const item=this.data.record.items.find(i=>i._id===e.currentTarget.dataset.id);this.setData({editingItem:item._id,input:item.title});},
 onCancelEdit(){this.setData({editingItem:'',input:''});},
 onRemove(e){return runAction(this,client=>client.call('meeting.remove',{id:this.id,itemId:e.currentTarget.dataset.id}),record=>this.setData({record}));},
 onWishesMore(){if(this.data.wishCursor)return runAction(this,client=>client.call('wish.list',{visibility:'shared',cursor:this.data.wishCursor}),value=>this.setData({wishes:this.data.wishes.concat(value.items),wishCursor:value.nextCursor}));},
 onMemory(){platform.navigateTo({url:'/pages/memory-edit/index?meetingId='+encodeURIComponent(this.id)});}
 };}
function letters(platform,application){const b=base(platform,application);return {...b,updateTopics:['letter'],data:{...b.data,nextCursor:null},
 async onOverviewLoaded(p,s,t){if(!s)return;const value=resultData(await t.state.client.call('letter.list',{}));if(current(this,t))this.setData(value);},
 onWrite(){platform.navigateTo({url:'/pages/letter-edit/index'});},onOpen(e){platform.navigateTo({url:'/pages/letter-detail/index?id='+encodeURIComponent(e.currentTarget.dataset.id)});},
 onMore(){if(this.data.nextCursor)return runAction(this,client=>client.call('letter.list',{cursor:this.data.nextCursor}),v=>this.setData({items:this.data.items.concat(v.items),nextCursor:v.nextCursor}));}
 };}
function letterDetail(platform,application){const b=base(platform,application);return {...b,updateTopics:['letter'],onLoad(o){this.id=o.id || '';},
 async onOverviewLoaded(p,s,t){if(!s)return;const record=resultData(await t.state.client.call('letter.get',{id:this.id}));if(current(this,t))this.setData({record});},
 onOpen(){return runAction(this,client=>client.call('letter.open',{id:this.id}),record=>this.setData({record}));},
 onEdit(){platform.navigateTo({url:'/pages/letter-edit/index?id='+encodeURIComponent(this.id)});},
 onWithdraw(){return runAction(this,client=>client.call('letter.withdraw',{id:this.id}),record=>{this.setData({record});if(platform.showToast)platform.showToast({title:'已撤回到草稿',icon:'success'});});},
 onCherish(){return runAction(this,client=>client.call('letter.cherish',{id:this.id}),v=>platform.navigateTo({url:'/pages/memory-detail/index?id='+encodeURIComponent(v._id)}));}
 };}
function letterEdit(platform,application){const b=base(platform,application);return {...b,updateTopics:['letter'],data:{...b.data,title:'',text:'',openDate:'',canEdit:false},
 onLoad(o){this.id=o.id || '';this.request=requestId();},
 async onOverviewLoaded(p,s,t){if(!s)return;const key=JSON.stringify([p._id,s._id,s.relationId]);if(this._draftScope===key)return;const date=today(Date.now()+86400000);
 this.setData({title:'',text:'',openDate:date,photos:[],canEdit:false});
 if(this.id){const record=resultData(await t.state.client.call('letter.get',{id:this.id}));if(!current(this,t))return;if(!record.canEdit)throw Error('这封信已经不能修改。');this.setData({title:record.title,text:record.text,openDate:record.openDate,photos:record.photos});this._savedMediaIds=new Set(record.mediaIds);}
 this._draftScope=key;this._relationId=s.relationId || null;this.setData({canEdit:true});},
 onInput(e){this.setData({[e.currentTarget.dataset.key]:e.detail.value});},
 async onPhotos(){if(this.data.busy || this.data.loading || !this.data.canEdit || this.data.photos.length>=3)return;const state=application().globalData,scope=this._draftScope,user=state.session.currentUserId(),version=state.session.version ? state.session.version():0;
 const active=()=>!this._disposed && scope===this._draftScope && user===state.session.currentUserId() && (!state.session.version || version===state.session.version());this._picking=true;this.setData({busy:true,error:''});
 try{const photos=await chooseLetterPhotos(platform,state.client,3-this.data.photos.length,active,ids=>state.photos.discard(ids));if(active())this.setData({photos:this.data.photos.concat(photos)});}catch(e){if(active())this.setData({error:e.message});}finally{this._picking=false;if(active()){this.setData({busy:false});flushUpdates(this);}}},
 onRemovePhoto(e){if(!this.data.busy)this.setData({photos:this.data.photos.filter(p=>p._id!==e.currentTarget.dataset.id)});},
 onSave(e){if(this._picking || !this.data.canEdit)return;const send=e.currentTarget.dataset.send===true;return runAction(this,client=>client.call('letter.save',{id:this.id,title:this.data.title,text:this.data.text,openDate:this.data.openDate,mediaIds:this.data.photos.map(p=>p._id),send,requestId:this.request,relationId:this._relationId}),record=>{this._savedMediaIds=new Set(record.mediaIds);this.id=record._id;if(record.status!==(send ? 'sent':'draft') || record.title!==this.data.title.trim() || record.text!==this.data.text.trim())throw Error('上次操作已经保存，当前修改还在，请再保存一次。');if(platform.showToast)platform.showToast({title:send ? '信已寄出':'草稿已保存',icon:'success'});platform.navigateBack({delta:1});});},
 onUnload(){b.onUnload.call(this);const state=application().globalData;if(state.photos)state.photos.discard(this.data.photos.filter(p=>!this._savedMediaIds || !this._savedMediaIds.has(p._id)).map(p=>p._id)).catch(()=>{});}
 };}
function revisit(platform,application){const b=base(platform,application);return {...b,updateTopics:['moment','memory'],data:{...b.data,total:0,anniversary:false,restarted:false},
 async onOverviewLoaded(p,s,t){if(!s)return;if(this.data.record){try{const record=resultData(await t.state.client.call(this.kind+'.get',{id:this.data.record._id}));if(current(this,t))this.setData({record});return;}catch(e){if(current(this,t))this.setData({record:null});throw e;}}
 const value=resultData(await t.state.client.call('revisit.pick',{seen:[]}));if(current(this,t))this.apply(value);},
 apply(v){this.kind=v.kind;this._seen=[...(this._seen || []),...(v.record ? [v.record._id]:[])].slice(-100);this.setData(v);},
 onNext(){return runAction(this,client=>client.call('revisit.pick',{seen:this._seen || []}),v=>this.apply(v));},
 onOriginal(){if(this.data.record)platform.navigateTo({url:'/pages/'+this.kind+'-detail/index?id='+encodeURIComponent(this.data.record._id)});},
 onRecord(){platform.navigateTo({url:'/pages/moment-edit/index'});}
 };}
module.exports={coupleEdit,meeting,letters,letterDetail,letterEdit,revisit};
