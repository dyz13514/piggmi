const c=require('./content.js');
const {partnerOf}=require('./weather-sharing.js');
const {DomainError}=require('./errors.js');
const limits={title:20,caption:100,memoTitle:24,memo:120,footer:50};
function view(state,space){
 const value=space.wePage || {},media=state.media.find(m=>m._id===value.coverMediaId);
 return {...value,coverPath:media && media.status!=='pending' ? media.path : ''};
}
function save(store,context,data){return store.transaction(state=>{
 const {user,space}=c.currentSpace(state,context),partner=partnerOf(state,user),patch={};
 if(Object.prototype.hasOwnProperty.call(data,'relationId') && data.relationId!==(space.relationId || null))throw new DomainError('FORBIDDEN','配对已变化，请重新打开编辑器。');
 if(!data.patch || typeof data.patch!=='object' || Array.isArray(data.patch))throw new DomainError('INVALID_INPUT','请填写要修改的内容。');
 for(const key of Object.keys(data.patch)){
  if(key in limits)patch[key]=c.text(data.patch[key],limits[key],'文字',false);
  else if(key==='coverMediaId'){
   const id=c.text(data.patch[key],160,'封面',false);
   const media=state.media.find(m=>m._id===id && m.ownerId===user._id && m.spaceId===space._id && (!m.status || m.status==='ready') && m.kind!=='letter');
   if(id && !media)c.forbidden();patch[key]=id;
  }else throw new DomainError('INVALID_INPUT','不支持的封面内容。');
 }
 for(const target of state.spaces.filter(s=>s._id===space._id || (partner && s._id===partner.spaceId)))target.wePage={...target.wePage,...patch};
 return view(state,space);
});}
module.exports={save,view};
