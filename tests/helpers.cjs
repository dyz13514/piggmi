const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
function load(relative) {
  const file = path.join(root, relative);
  return fs.existsSync(file) ? require(file) : {};
}
function makeState() { return { users: [], spaces: [], invitations: [] }; }
function makeClock(initialMs = 1800000000000) {
  let now = initialMs;
  return { now: () => now, advance: ms => { now += ms; } };
}
function makeIds() {
  let index = 0;
  return { newId: () => `id-${++index}`, newToken: () => `LOCAL-${++index}` };
}
module.exports = { load, makeState, makeClock, makeIds, root };
