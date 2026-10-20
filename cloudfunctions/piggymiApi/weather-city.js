const {DomainError}=require('./domain/errors.js');
const cities=require('./data/weather-cities.json');
// GeoNames city centres, not device coordinates. No third-party reverse lookup.
function locate({latitude,longitude}){
 if(!Number.isFinite(latitude) || Math.abs(latitude)>90 || !Number.isFinite(longitude) || Math.abs(longitude)>180)throw new DomainError('INVALID_INPUT','位置无效，请重新定位。');
 latitude=Math.round(latitude*10)/10;longitude=Math.round(longitude*10)/10;
 const radians=Math.PI/180,lat=latitude*radians;
 const distance=city=>{const dLat=(city[2]-latitude)*radians,dLon=(city[3]-longitude)*radians;return 12742*Math.asin(Math.min(1,Math.sqrt(Math.sin(dLat/2)**2+Math.cos(lat)*Math.cos(city[2]*radians)*Math.sin(dLon/2)**2)));};
 let nearest=null,best=Infinity;
 for(const city of cities){const km=distance(city);if(km<best){best=km;nearest=city;}}
 if(!nearest || best>150)throw new DomainError('CITY_UNAVAILABLE','暂未识别到城市，可以手动选择天气城市。');
 const nearby=cities.filter(c=>c[5]===nearest[5] && c[4]>=200000 && distance(c)<=25 && distance(c)<=best+15).sort((a,b)=>b[4]-a[4]);
 const city=nearby[0] || nearest;
 return {city:{id:city[0],name:city[1],latitude:Math.round(city[2]*10)/10,longitude:Math.round(city[3]*10)/10}};
}
function byName(value){
 if(typeof value!=='string' || !value.trim() || value.length>80)return null;
 const name=value.trim().replace(/市$/,'').toLowerCase();
 const matches=cities.filter(c=>c[1].replace(/市$/,'').toLowerCase()===name || c[7].toLowerCase()===name);
 // An ambiguous name (for example Dublin in several countries) needs an
 // explicitly selected city; never guess another person's location.
 if(matches.length!==1)return null;
 const city=matches[0];return {id:city[0],name:city[1],latitude:Math.round(city[2]*10)/10,longitude:Math.round(city[3]*10)/10};
}
module.exports={locate,byName};
