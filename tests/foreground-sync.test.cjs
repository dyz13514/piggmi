const test = require('node:test');
const assert = require('node:assert/strict');
const {createReadClient} = require('../miniprogram/services/read-cache');
test('default daily feed joins calendar requests but separates member filters and forced refreshes',async()=>{
  let calls=0;
  const client=createReadClient({call:async()=>({ok:true,data:{items:[],count:++calls}})},{session:{currentUserId:()=> 'A'}});
  const date='2026-12-14';
  await Promise.all([client.read('moment.list',{date}),client.read('moment.list',{date,owner:'all'})]);
  await client.read('moment.list',{owner:'all',date});
  assert.equal(calls,1);
  await client.read('moment.list',{date,owner:'mine'});
  await client.read('moment.list',{date,owner:'partner'});
  await client.read('moment.list',{date},{force:true});
  assert.equal(calls,4);
});
