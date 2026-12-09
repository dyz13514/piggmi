const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const destinations = [
  path.join(root, 'cloudfunctions/piggymiApi'),
  path.join(root, 'cloudfunctions/piggymiExport')
];
for (const destination of destinations) {
  // This directory is generated; clear obsolete modules before copying the source.
  fs.rmSync(path.join(destination, 'domain'), { recursive: true, force: true });
  fs.cpSync(path.join(root, 'miniprogram/domain'), path.join(destination, 'domain'), { recursive: true });
  fs.mkdirSync(path.join(destination, 'data'), { recursive: true });
  fs.copyFileSync(path.join(root, 'miniprogram/data/local-store.js'), path.join(destination, 'data/local-store.js'));
}
console.log('Cloud function domain bundles refreshed from the shared source');
