// Run with an already authorized official CloudBase CLI. Never stores credentials.
const { execFileSync } = require('node:child_process');
const { envId, dbTag } = require('../cloudbaserc.json');
const cli = process.argv[2] || 'tcb';
// The NoSQL instance tag is per-environment. A new environment has a different
// one: pass TCB_DB_TAG=<tag> (or set "dbTag" in cloudbaserc.json) before
// provisioning it. The legacy default keeps the original env working as-is.
const tag = process.env.TCB_DB_TAG || dbTag || 'tnt-crz4rxam0';
function run(args) {
  return execFileSync(cli, args.concat('--json'), {
    encoding: 'utf8', env: { ...process.env, TCB_DISABLE_REPORT: '1' }, stdio: ['ignore', 'pipe', 'pipe']
  });
}
function api(action, body) {
  return run(['api', 'tcb', action, '--api-version', '2018-06-08', '--body', JSON.stringify({ EnvId: envId, ...body })]);
}
function configureUpdates() {
  api('ModifySafeRule', { CollectionName: 'piggymi_users', AclTag: 'CUSTOM', Rule: JSON.stringify({ read: 'auth != null && auth.openid != null && doc._openid == auth.openid', write: false }) });
}
if (process.argv.includes('--updates-only')) {
  configureUpdates();
  console.log('Own-user update stream ready; client writes remain disabled.');
  process.exit(0);
}
function index(IndexName, keys, unique = false) {
  return { IndexName, MgoKeySchema: { MgoIndexKeys: keys.map(([Name, Direction]) => ({ Name, Direction })), MgoIsUnique: unique } };
}
const checkinsOnly=process.argv.includes('--checkins-only'),lettersOnly=process.argv.includes('--letters-only'),periodsOnly=process.argv.includes('--periods-only');
const tables = periodsOnly ? ['periods'] : lettersOnly ? ['letters'] : checkinsOnly ? ['habits','checkins'] : ['users', 'spaces', 'invitations', 'wishes', 'countdowns', 'moments', 'memories', 'media', 'interactions', 'habits', 'checkins','letters','periods'];
for (const table of tables) {
  const name = `piggymi_${table}`;
  try { api('CreateTable', { Tag: tag, TableName: name, PermissionInfo: { AclTag: 'ADMINONLY', EnvId: envId } }); }
  catch (error) {
    const detail = String(error.stdout || '') + String(error.stderr || '');
    if (!/exist|已存在/i.test(detail)) throw error;
  }
  // Apply explicitly even on existing collections; never drops or imports records.
  api('ModifyDatabaseACL', { CollectionName: name, AclTag: 'ADMINONLY' });
  const indexes = [];
  if (['wishes', 'countdowns', 'moments', 'memories', 'media', 'interactions', 'habits', 'checkins','letters','periods'].includes(table)) indexes.push(index('space_id', [['spaceId', '1'], ['_id', '1']]));
  if(table==='periods'){indexes.push(index('owner_start',[['ownerId','1'],['startDate','-1']]));indexes.push(index('owner_request',[['ownerId','1'],['requestId','1']],true));}
  if (table === 'checkins') indexes.push(index('owner_habit_date', [['ownerId','1'],['habitId','1'],['date','1']], true));
  if (table === 'invitations') indexes.push(index('invite_token', [['token', '1']], true));
  if (table === 'interactions') indexes.push(index('recipient_created', [['_openid', '1'], ['createdAt', '-1']]));
  if (indexes.length) {
    const description = api('DescribeTable', { Tag: tag, TableName: name });
    const start = description.indexOf('{');
    const data = JSON.parse(description.slice(start)).data;
    const present = data.Indexes || [];
    const missing = indexes.filter(item => !present.some(existing => existing.Name === item.IndexName || existing.IndexName === item.IndexName));
    if (missing.length) api('UpdateTable', { Tag: tag, TableName: name, CreateIndexes: missing });
  }
  console.log(`${name}: private, indexes ready`);
}
if(!checkinsOnly && !lettersOnly && !periodsOnly){
configureUpdates();
api('ModifySafeRule', { CollectionName: 'piggymi_interactions', AclTag: 'CUSTOM', Rule: JSON.stringify({ read: 'doc._openid == auth.openid', write: false }) });
run(['storage', 'set-acl', '--acl', 'PRIVATE']);
console.log('Recipient-only interaction stream and private storage ready.');
}
