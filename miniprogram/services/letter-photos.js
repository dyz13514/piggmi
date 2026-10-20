const {preparePhoto}=require('./photo-processing.js');
const {requestId}=require('./content-ui.js');
const invoke=(target,name,options)=>new Promise((resolve,reject)=>target[name]({...options,success:resolve,fail:reject}));
async function chooseLetterPhotos(platform,client,count,active,discard=async()=>{}){
 let picked;
 try{picked=await invoke(platform,'chooseMedia',{count,mediaType:['image'],sourceType:['album','camera'],sizeType:['compressed']});}
 catch(error){if(/cancel/i.test(error.errMsg || ''))return [];throw Error('照片选择失败，请重试。');}
 const photos=[];
 const clean=()=>discard(photos.map(p=>p._id)).catch(()=>{});
 try{
 for(const file of picked.tempFiles || []){
  if(!active()){await clean();return [];}
  const processed=await preparePhoto(platform,file,{sealed:true,active});if(!processed || !active()){await clean();return [];}
  const data=await invoke(platform.getFileSystemManager(),'readFile',{filePath:processed.tempFilePath,encoding:'base64'});
  if(!active()){await clean();return [];}
  const result=await client.call('letterPhoto.add',{encoded:data.data,requestId:requestId()});
  if(!result.ok)throw Error(result.error.message);
  photos.push(result.data);
 }
 if(!active()){await clean();return [];}return photos;
 }catch(error){await clean();throw error;}
}
module.exports={chooseLetterPhotos};
