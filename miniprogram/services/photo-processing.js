const { DomainError } = require('../domain/errors.js');
const invoke=(target,name,options)=>new Promise((resolve,reject)=>target[name]({...options,success:resolve,fail:reject}));
const MB=1024*1024;
async function fileSize(platform,path,fallback) {
  const fs=platform.getFileSystemManager && platform.getFileSystemManager();
  if(fs && fs.getFileInfo) {const info=await invoke(fs,'getFileInfo',{filePath:path});if(Number.isFinite(info.size))return info.size;}
  if(Number.isFinite(fallback) && fallback>0)return fallback;
  throw new DomainError('MEDIA_SIZE_UNKNOWN','暂时无法确认照片大小，请重新选择。');
}
async function preparePhoto(platform,file,{avatar=false,sealed=false,active=()=>true,onCompress}={}) {
  if(!active())return null;
  const limit=sealed ? 160*1024 : avatar ? 512*1024 : MB,target=sealed ? 110*1024 : avatar ? 160*1024 : 500*1024,longEdge=sealed ? 1100 : avatar ? 800 : 1600;
  const path=file.tempFilePath,size=await fileSize(platform,path,file.size);
  if(size>20*MB)throw new DomainError('MEDIA_TOO_LARGE','原图超过 20 MB，请先缩小后再选择。');
  if(!active())return null;
  if(!platform.getImageInfo)throw new DomainError('MEDIA_UNAVAILABLE','当前环境无法处理照片，请在微信中重新选择。');
  const info=await invoke(platform,'getImageInfo',{src:path});
  if(!Number.isFinite(info.width) || !Number.isFinite(info.height) || info.width<=0 || info.height<=0)throw Error('Invalid image dimensions');
  if(size<=target && Math.max(info.width,info.height)<=longEdge)return {tempFilePath:path,size};
  if(!platform.compressImage)throw new DomainError('MEDIA_UNAVAILABLE','当前环境无法压缩照片，请选择较小的照片。');
  if (active() && onCompress) onCompress();
  let best;
  for(const [index,quality] of [78,64,50].entries()) {
    if(!active())return null;
    const edge=longEdge*(index===2 ? .7 : index===1 ? .85 : 1),ratio=Math.min(1,edge/Math.max(info.width,info.height));
    try {
      const result=await invoke(platform,'compressImage',{src:file.tempFilePath,quality,compressedWidth:Math.max(1,Math.round(info.width*ratio)),compressedHeight:Math.max(1,Math.round(info.height*ratio))});
      if(!active())return null;
      const bytes=await fileSize(platform,result.tempFilePath,result.size);
      if(!active())return null;
      if(!bytes || !result.tempFilePath) throw Error('Empty image');
      if (!best || bytes < best.size) best={tempFilePath:result.tempFilePath,size:bytes};
      if(bytes<=target)break;
    } catch (error) {
      if (!active()) return null;
      // A working first pass below the hard limit beats failing for missing
      // the preferred size on a subsequent compression pass.
      if (best && best.size<=limit) return best;
      if (index===2 && !best) throw new DomainError('MEDIA_COMPRESS_FAILED','照片处理失败，请重新选择或换一张照片。');
    }
  }
  if(best.size>limit)throw new DomainError('MEDIA_TOO_LARGE',`压缩后照片仍超过${sealed ? ' 160 KB' : avatar ? ' 512 KB' : ' 1 MB'}，请换一张较小的照片。`);
  return best;
}
module.exports={preparePhoto,fileSize};
