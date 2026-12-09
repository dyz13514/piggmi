const c=require('./content.js');
const {DomainError}=require('./errors.js');
function photoView(media){return {_id:media._id,path:media.path,...(media.kind==='letter' ? {encoded:media.encoded} : {})};}
function add(store,context,data,{clock,ids}){return store.transaction(state=>{
 const {user,space}=c.currentSpace(state,context);
 const encoded=data.encoded;
 // JPEG/PNG only. Bounded private DB blobs have no public storage object or URL.
 if(typeof encoded!=='string' || encoded.length>220000 || !/^(?:\/9j\/|iVBORw0KGgo)/.test(encoded) || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))throw new DomainError('INVALID_INPUT','信纸照片请压缩到 160 KB 以内。');
 const requestId=c.text(data.requestId,100,'请求标识');
 const prior=state.media.find(m=>m.ownerId===user._id && m.kind==='letter' && m.requestId===requestId);
 if(prior)return photoView(prior);
 const id=ids.newId(),media={_id:id,spaceId:space._id,ownerId:user._id,path:'letter-private:'+id,kind:'letter',encoded,status:'ready',createdAt:clock.now(),requestId};
 state.media.push(media);return photoView(media);
});}
module.exports={add,photoView};
