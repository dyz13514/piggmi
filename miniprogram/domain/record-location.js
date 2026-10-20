const {DomainError}=require('./errors.js');
function location(value){
 if(value===undefined || value===null)return null;
 if(typeof value!=='object' || Array.isArray(value))throw new DomainError('INVALID_INPUT','地点格式无效。');
 const text=(v,max)=>{if(typeof v!=='string' || Array.from(v.trim()).length>max)throw new DomainError('INVALID_INPUT','地点名称或细节太长。');return v.trim();};
 const name=text(value.name,80),address=text(value.address===undefined ? '' : value.address,160);
 if(!name && !address)return null;
 const result={name,address};
 if(value.latitude!==undefined || value.longitude!==undefined){
  if(!Number.isFinite(value.latitude) || Math.abs(value.latitude)>90 || !Number.isFinite(value.longitude) || Math.abs(value.longitude)>180)throw new DomainError('INVALID_INPUT','地图位置无效，请重新选点。');
  result.latitude=Math.round(value.latitude*1e6)/1e6;result.longitude=Math.round(value.longitude*1e6)/1e6;
 }
 return result;
}
module.exports={location};
