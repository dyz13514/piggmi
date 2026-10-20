const invoke=(target,name,options)=>new Promise((resolve,reject)=>target[name]({...options,success:resolve,fail:reject}));
// Only cover/avatar files live here. No record text, private attachments or signed
// URLs are persisted; every lookup follows an authorized user/relationship read.
function createPresentationImages(platform,environment=''){
 const storageKey='piggymi.presentation-images.v1:'+environment,fs=platform.getFileSystemManager && platform.getFileSystemManager(),directory=platform.env && platform.env.USER_DATA_PATH;
 let manifest={scope:'',files:[]},epoch=0;const pending=new Map();
 try{const saved=platform.getStorageSync(storageKey);if(saved && typeof saved.scope==='string' && Array.isArray(saved.files))manifest={scope:saved.scope,files:saved.files.filter(f=>typeof f.key==='string' && safe(f.path)).slice(-8)};}catch(_){}
 function safe(path){return directory && typeof path==='string' && path.startsWith(directory+'/presentation-') && !path.includes('..');}
 function persist(){try{platform.setStorageSync(storageKey,manifest);}catch(_){}}
 function remove(path){if(fs && fs.unlink && safe(path))invoke(fs,'unlink',{filePath:path}).catch(()=>{});}
 function clear(){epoch++;for(const file of manifest.files)remove(file.path);manifest={scope:'',files:[]};pending.clear();persist();}
 function scope(profile,space){const next=JSON.stringify([profile._id,space && space._id,space && space.relationId,space && space.memberIds]);if(manifest.scope!==next){clear();manifest.scope=next;persist();}}
 function path(key,fallback){return manifest.files.find(f=>f.key===key)?.path || fallback;}
 function forget(key){const found=manifest.files.find(f=>f.key===key);manifest.files=manifest.files.filter(f=>f.key!==key);if(found)remove(found.path);persist();}
 async function warm(key,source,isActive=()=>true){
  if(!key || !source || !manifest.scope || !directory || !fs || !fs.copyFile)return source;
  const cached=path(key);if(cached)return cached;
  if(pending.has(key))return pending.get(key);
  const ticket=epoch;
  const task=(async()=>{
   let temp=source;
   if(/^https:\/\//.test(source)){
    if(!platform.downloadFile)return source;
    const downloaded=await invoke(platform,'downloadFile',{url:source});if(downloaded.statusCode!==200)return source;temp=downloaded.tempFilePath;
   }else if(!/^(wxfile:|http:\/\/tmp\/|\/)/.test(source))return source;
   if(ticket!==epoch || !isActive())return source;
   const saved=directory+'/presentation-'+Date.now()+'-'+Math.random().toString(36).slice(2)+'.jpg';
   await invoke(fs,'copyFile',{srcPath:temp,destPath:saved});
   if(ticket!==epoch || !isActive()){remove(saved);return source;}
   manifest.files.push({key,path:saved});while(manifest.files.length>8)remove(manifest.files.shift().path);persist();return saved;
  })().catch(()=>source).finally(()=>{if(pending.get(key)===task)pending.delete(key);});
  pending.set(key,task);return task;
 }
 return {scope,path,warm,forget,clear};
}
module.exports={createPresentationImages};
