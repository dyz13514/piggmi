const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const {createRuntime}=require(root+'/miniprogram/services/client.js');
async function main(){
const saved=new Map(),wx={getStorageSync:k=>saved.get(k),setStorageSync:(k,v)=>saved.set(k,JSON.parse(JSON.stringify(v)))};
const app={globalData:{...createRuntime(wx,{dataMode:'local',localTestTools:true}),dataMode:'local'}},{client,session}=app.globalData;
await client.call('profile.get');await client.call('space.create');const inv=(await client.call('invite.create')).data;session.selectUser('demo-b');await client.call('profile.get');await client.call('invite.accept',{token:inv.token});session.selectUser('demo-a');
await client.call('moment.create',{text:'baseline',requestId:'m'});await client.call('memory.create',{text:'baseline',title:'baseline',date:'2026-10-15',requestId:'a'});await client.call('wish.create',{title:'baseline',kind:'mine',visibility:'shared',requestId:'w'});await client.call('countdown.create',{title:'baseline',targetDate:'2026-12-01',requestId:'c'});
let calls=[];const call=client.call;client.call=(action,data)=>{calls.push(action);return call(action,data);};
const pages={};for(const name of ['index','wishes','memories']){let def;const file=path.join(root,'miniprogram/pages',name,'index.js');vm.runInNewContext(fs.readFileSync(file,'utf8'),{Page:d=>def=d,getApp:()=>app,wx,require:n=>require(path.resolve(path.dirname(file),n))});pages[name]={...def,data:JSON.parse(JSON.stringify(def.data)),clears:0,loaders:0,setData(data){if(this.data.profile&&data.loading===true)this.loaders++;if(this.data.items&&this.data.items.length&&Array.isArray(data.items)&&!data.items.length)this.clears++;Object.assign(this.data,data);}};}
const result=[];let previous;for(const name of ['index','wishes','memories','index','wishes','memories']){if(previous)pages[previous].onHide();calls=[];await pages[name].onShow();result.push({page:name,requests:calls.length,actions:[...calls]});previous=name;}
console.log(JSON.stringify({scenario:'local transport with production page lifecycle; no cloud/network calls; excludes identity handshake and live watch',sequence:result,warmClears:Object.fromEntries(Object.entries(pages).map(([key,page])=>[key,{listClear:page.clears,loadingWithExistingProfile:page.loaders}]))},null,2));
}main().catch(error=>{console.error(error);process.exitCode=1;});
