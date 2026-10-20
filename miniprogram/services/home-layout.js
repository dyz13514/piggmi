// Personal layout only: moving a module never remounts its data component.
const MODULES=[
 {id:'letters',label:'时光信箱',icon:'heart'},
 {id:'weather',label:'两地天气',icon:'flower'},
 {id:'period',label:'经期与排卵',icon:'calendar'},
 {id:'countdowns',label:'期待的日子',icon:'calendar'},
 {id:'interaction',label:'想你和抱抱',icon:'hug'},
 {id:'mood',label:'今日心情',icon:'sparkle'},
 {id:'records',label:'日常与打卡',icon:'album'}
];
const DEFAULT_ORDER=MODULES.map(m=>m.id);
function normalize(order){return [...new Set((Array.isArray(order) ? order:[]).filter(id=>DEFAULT_ORDER.includes(id))),...DEFAULT_ORDER].filter((id,i,all)=>all.indexOf(id)===i);}
const key=(userId,environment)=>`piggymi.home-layout.v1:${environment || 'local'}:${encodeURIComponent(userId)}`;
function load(platform,userId,environment){try{return normalize(platform.getStorageSync && platform.getStorageSync(key(userId,environment)));}catch(_){return DEFAULT_ORDER.slice();}}
function save(platform,userId,environment,order){const next=normalize(order);try{platform.setStorageSync(key(userId,environment),next);}catch(_){throw Error('顺序没有保存，请重试。');}return next;}
function move(order,id,step){const next=normalize(order),from=next.indexOf(id),to=from+step;if(![-1,1].includes(step) || from<0 || to<0 || to>=next.length)return next;[next[from],next[to]]=[next[to],next[from]];return next;}
const positions=order=>Object.fromEntries(normalize(order).map((id,i)=>[id,i]));
// Stable rows slide to their new slots; the home components keep their own state.
const rows=order=>{const at=positions(order);return MODULES.map(m=>({...m,position:at[m.id],first:at[m.id]===0,last:at[m.id]===MODULES.length-1}));};
module.exports={MODULES,DEFAULT_ORDER,normalize,load,save,move,positions,rows};
