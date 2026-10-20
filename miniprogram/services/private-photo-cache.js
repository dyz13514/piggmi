const invoke=(target,name,options)=>new Promise((resolve,reject)=>target[name]({...options,success:resolve,fail:reject}));
function createPrivatePhotoCache(platform){
 const paths=new Map();let sequence=0,epoch=0;
 const fs=platform.getFileSystemManager && platform.getFileSystemManager(),directory=platform.env && platform.env.USER_DATA_PATH;
 const ready=fs && fs.readdir && directory ? invoke(fs,'readdir',{dirPath:directory}).then(value=>Promise.all((value.files || []).filter(name=>/^letter-[0-9]+-[0-9]+\.(jpg|png)$/.test(name)).map(name=>invoke(fs,'unlink',{filePath:directory+'/'+name}).catch(()=>{})))).catch(()=>{}) : Promise.resolve();
 async function resolve(value,isActive=()=>true){
  const version=epoch,active=()=>isActive() && epoch===version;await ready;
  if(!active())throw Error('账号状态已变化，请重新打开。');
  if(!value || typeof value!=='object')return value;
  if(Array.isArray(value))return Promise.all(value.map(v=>resolve(v,active)));
  const result={...value};
  if(result.encoded && result._id){
   if(!platform.getFileSystemManager || !platform.env || !platform.env.USER_DATA_PATH)throw Error('当前环境无法读取信纸照片，请在微信中打开。');
   let path=paths.get(result._id);
   if(!path){
    path=platform.env.USER_DATA_PATH+'/letter-'+Date.now()+'-'+(++sequence)+(result.encoded.startsWith('/9j/') ? '.jpg':'.png');
    await invoke(platform.getFileSystemManager(),'writeFile',{filePath:path,data:result.encoded,encoding:'base64'});
    if(!active()){await invoke(platform.getFileSystemManager(),'unlink',{filePath:path}).catch(()=>{});throw Error('账号状态已变化，请重新打开。');}
    paths.set(result._id,path);
   }
   result.path=path;delete result.encoded;
  }
  for(const key of Object.keys(result))if(result[key] && typeof result[key]==='object')result[key]=await resolve(result[key],active);
  if(!active())throw Error('账号状态已变化，请重新打开。');
  return result;
 }
 function clear(){epoch++;const fs=platform.getFileSystemManager && platform.getFileSystemManager();for(const path of paths.values())if(fs)invoke(fs,'unlink',{filePath:path}).catch(()=>{});paths.clear();}
 return {resolve,clear};
}
module.exports={createPrivatePhotoCache};
