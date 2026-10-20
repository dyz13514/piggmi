const {readingClient}=require('../../services/read-cache.js');
const {requestId}=require('../../services/content-ui.js');
const {touch}=require('../../services/feedback.js');
const {setOverlayDock}=require('../../services/dock-visibility.js');
const {today}=require('../../domain/calendar.js');
const {marks,customMark}=require('../../domain/checkin-marks.js');
Component({
  behaviors:[require('../../services/motion-behavior.js')],
  properties:{userId:String,date:String,me:{type:null,value:null},partner:{type:null,value:null}},
  data:{items:[],loading:true,busy:false,error:'',editable:false,canManage:false,isToday:false,sheetOpen:false,title:'',managed:null,annotation:null,markEmoji:'',markNote:'',marks,suggestions:['健身','喝水','拉屎']},
  observers:{'userId,date,partner._id':function(){if(this._attached)this.sync();}},
  lifetimes:{attached(){this._attached=true;this._visible=true;this.sync();},detached(){this.stopUpdates();this._attached=false;this._visible=false;this._serial=(this._serial || 0)+1;setOverlayDock(this,false);}},
  pageLifetimes:{show(){this._visible=true;this.sync();if(this.data.sheetOpen)setOverlayDock(this,true);},hide(){this.stopUpdates();this._visible=false;this._serial=(this._serial || 0)+1;this.setData({busy:false});}},
  methods:{
    scope(){const state=getApp().globalData;return JSON.stringify([this.properties.userId,this.properties.date,this.properties.partner && this.properties.partner._id,state.session && state.session.version ? state.session.version() : 0]);},
    sync(){
      if(!this._attached || !this._visible || !this.properties.userId || !this.properties.date)return;
      const scope=this.scope();if(scope!==this._scope){this._scope=scope;this._serial=(this._serial || 0)+1;this.setData({items:[],editable:false,canManage:false,isToday:false,error:'',title:'',sheetOpen:false,managed:null,annotation:null,markEmoji:'',markNote:'',busy:false});setOverlayDock(this,false);}
      this.watchUpdates();return this.load();
    },
    stopUpdates(){if(this._updatesStop)this._updatesStop();this._updatesStop=null;this._updatesUser=null;this._updatePending=false;},
    watchUpdates(){
      const state=getApp().globalData,id=this.properties.userId;
      if(this._updatesStop && this._updatesUser===id)return;
      this.stopUpdates();if(!state.subscribeUpdates)return;this._updatesUser=id;
      this._updatesStop=state.subscribeUpdates(event=>{
        if(!this._visible || state.session.currentUserId()!==id)return;
        if((event.topics || []).some(topic=>['checkin','profile','space'].includes(topic))){
          if(this.data.busy)this._updatePending=true;else this.load();
        }
      });
    },
    valid(serial,scope){const state=getApp().globalData;return this._attached && this._visible && this._serial===serial && this.scope()===scope && state.session.currentUserId()===this.properties.userId;},
    async load(force=false){
      if(this.data.busy || !this._visible)return false;
      const serial=this._serial=(this._serial || 0)+1,scope=this.scope();this.setData({loading:!this.data.items.length,error:''});
      try{const result=await readingClient(getApp().globalData.client,force).call('checkin.list',{date:this.properties.date});if(!this.valid(serial,scope))return false;if(!result.ok)throw Error(result.error.message);this.apply(result.data);return true;}
      catch(error){if(this.valid(serial,scope))this.setData({error:error.message || '打卡暂时没读取到，点一下重试。'});return false;}
      finally{if(this.valid(serial,scope))this.setData({loading:false});}
    },
    apply(value){if(!value || !Array.isArray(value.items) || typeof value.editable!=='boolean')throw Error('打卡服务待更新。');this.setData({items:value.items.map(item=>({...item,canEdit:item.canEdit===undefined ? !item.archived : item.canEdit})),editable:value.editable,canManage:value.canManage===undefined ? this.properties.date===today(Date.now()) : value.canManage,isToday:this.properties.date===today(Date.now()),error:'',loading:false});},
    async write(action,data){
      if(this.data.busy || !this._visible)return;
      const serial=this._serial=(this._serial || 0)+1,scope=this.scope();this.setData({busy:true,error:''});
      try{
        const result=await getApp().globalData.client.call(action,{...data,date:this.properties.date});
        if(!this.valid(serial,scope))return;
        if(!result.ok)throw Error(result.error.message);
        if(data.emoji!==undefined || data.note!==undefined){
          const saved=result.data && Array.isArray(result.data.items) && result.data.items.find(item=>item._id===data.habitId);
          if(!saved || saved.mineEmoji!==data.emoji || saved.mineNote!==data.note.trim())throw Error('打卡标注服务待更新，暂未保存，请更新云函数后重试。');
        }
        this.apply(result.data);touch(wx);this.setData({sheetOpen:false,title:'',managed:null,annotation:null,markEmoji:'',markNote:''});setOverlayDock(this,false);this.triggerEvent('change',{date:this.properties.date});
      }
      catch(error){if(this.valid(serial,scope))this.setData({error:error.message || '没有保存成功，请重试。'});}
      finally{if(this.valid(serial,scope)){this.setData({busy:false});if(this._updatePending){this._updatePending=false;this.load();}}}
    },
    onRetry(){return this.load(true);},
    onRefresh(){return this.load(true);},
    onToggle(event){const item=this.data.items.find(value=>value._id===event.currentTarget.dataset.id);if(item && this.data.editable && item.canEdit)return this.write('checkin.set',{habitId:item._id,completed:!item.mineDone});},
    onCreate(event){if(this.data.busy || !this.data.canManage)return;this._requestId=requestId();this.setData({sheetOpen:true,managed:null,annotation:null,title:event && event.currentTarget && event.currentTarget.dataset.title || '',error:''});setOverlayDock(this,true);touch(wx);},
    onManage(event){const item=this.data.items.find(value=>value._id===event.currentTarget.dataset.id);if(!item || !item.canArchive || !this.data.canManage || this.data.busy)return;this.setData({sheetOpen:true,managed:item,annotation:null,error:''});setOverlayDock(this,true);touch(wx);},
    onAnnotate(event){
      const item=this.data.items.find(value=>value._id===event.currentTarget.dataset.id);
      if(!item || !item.mineDone || !item.canEdit || !this.data.editable || this.data.busy)return;
      this.setData({sheetOpen:true,managed:null,annotation:item,markEmoji:item.mineEmoji || '',markNote:item.mineNote || '',error:''});setOverlayDock(this,true);touch(wx);
    },
    onMarkEmoji(event){if(this.data.busy)return;const emoji=event.currentTarget.dataset.emoji;this.setData({markEmoji:emoji===this.data.markEmoji ? '' : emoji});},
    onCustomEmoji(event){if(!this.data.busy)this.setData({markEmoji:event.detail.value,error:''});},
    onMarkNote(event){this.setData({markNote:event.detail.value});},
    onSaveMark(){
      if(!this.data.annotation || this.data.busy)return;
      try{return this.write('checkin.set',{habitId:this.data.annotation._id,completed:true,emoji:customMark(this.data.markEmoji),note:this.data.markNote});}
      catch(error){this.setData({error:error.message});}
    },
    onTitle(event){this.setData({title:event.detail.value});},
    onSave(){if(!this.data.title.trim()){this.setData({error:'给打卡项目起个名字吧。'});return;}return this.write('checkin.create',{title:this.data.title,requestId:this._requestId});},
    onArchive(){if(this.data.managed)return this.write('checkin.archive',{id:this.data.managed._id});},
    onClose(){if(this.data.busy)return;this.setData({sheetOpen:false,managed:null,annotation:null,markEmoji:'',markNote:''});setOverlayDock(this,false);}
  }
});
