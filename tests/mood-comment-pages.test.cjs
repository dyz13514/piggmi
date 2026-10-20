const test=require('node:test'),assert=require('node:assert/strict');
const {createRuntime}=require('../miniprogram/services/client');
const {createDetailPage}=require('../miniprogram/services/journal-pages');
const {timelineRows,dailyMoodRows}=require('../miniprogram/services/journal-presentation');
const {monthGrid}=require('../miniprogram/services/memory-calendar');
function bind(value){return {...value,data:JSON.parse(JSON.stringify(value.data)),setData(data){Object.assign(this.data,data);}};}
async function setup(){
  const storage=new Map();
  const wx={getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,JSON.parse(JSON.stringify(v))),removeStorageSync:k=>storage.delete(k),
    navigateTo:()=>{},redirectTo:()=>{},navigateBack:()=>{},vibrateShort(){},showToast(){},
    chooseMedia:opts=>opts.success({tempFiles:[{tempFilePath:'/tmp/one.png'}]}),getFileSystemManager:()=>({saveFile:opts=>opts.success({savedFilePath:'wxfile://saved/one.png'}),removeSavedFile:opts=>opts.success({})})};
  const app={globalData:{...createRuntime(wx,{dataMode:'local',localTestTools:true}),dataMode:'local'}};
  const {client}=app.globalData;
  await client.call('profile.get');await client.call('space.create');
  return {wx,app,client};
}
const today=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
const event=dataset=>({currentTarget:{dataset}}),input=value=>({detail:{value}});
test('one mood check-in per day: the second pick refreshes the same entry',async()=>{
  const s=await setup(),date=today();
  await s.client.call('moment.setMood',{mood:'calm'});
  const first=(await s.client.call('moment.list',{date})).data.items.filter(item=>item.checkin);
  assert.equal(first.length,1);
  await s.client.call('moment.setMood',{mood:'happy'});
  const second=(await s.client.call('moment.list',{date})).data.items.filter(item=>item.checkin);
  assert.equal(second.length,1);assert.equal(second[0]._id,first[0]._id);assert.equal(second[0].mood,'happy');
  const rows=timelineRows(second,{_id:'demo-a',nickname:'小猪'},[{_id:'demo-a',nickname:'小猪'}]);
  assert.equal(rows[0].moodLabel,'开心');assert.equal(rows[0].commentCount,0);
});
test('calendar cells carry each member mood without opening the day',async()=>{
  const s=await setup(),date=today(),month=date.slice(0,7);
  await s.client.call('moment.setMood',{mood:'calm'});
  const days=(await s.client.call('moment.calendar',{month})).data.days;
  const summary=days.find(day=>day.date===date);
  assert.equal(summary.moods[0].mood,'calm');
  const cells=monthGrid(month,days,date,Date.now(),{_id:'demo-a',nickname:'小猪'},[{_id:'demo-a',nickname:'小猪'}]);
  const cell=cells.find(value=>value.date===date);
  assert.equal(cell.moods[0].moodLabel,'平静');assert.equal(cell.count,1);
  assert.deepEqual(dailyMoodRows(summary,{_id:'demo-a',nickname:'小猪'},[{_id:'demo-a',nickname:'小猪'}]).map(item=>item.moodLabel),['平静','等对方加入']);
});
test('detail page posts a comment, clears the draft and removes own comment',async()=>{
  const s=await setup();
  const record=(await s.client.call('moment.create',{requestId:'r',text:'晚安'})).data;
  const page=bind(createDetailPage('moment',s.wx,()=>s.app));
  page.onLoad({id:record._id});await page.onShow();
  assert.equal(page.data.commentRows.length,0);
  page.onCommentInput(input('想你'));await page.onCommentSend();
  assert.equal(page.data.record.commentCount,1);assert.equal(page.data.commentDraft,'');
  assert.equal(page.data.commentRows[0].text,'想你');assert.equal(page.data.commentRows[0].mine,true);
  await page.onCommentDelete(event({id:page.data.commentRows[0]._id}));
  assert.equal(page.data.record.commentCount,0);assert.equal(page.data.commentRows.length,0);
  // Reopening the page keeps the comment list in sync.
  const reopened=bind(createDetailPage('moment',s.wx,()=>s.app));
  await s.client.call('moment.comment',{id:record._id,text:'晚安呀'});
  reopened.onLoad({id:record._id});await reopened.onShow();
  assert.equal(reopened.data.commentRows[0].text,'晚安呀');
});
