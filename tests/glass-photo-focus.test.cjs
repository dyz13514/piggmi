const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { fitPhoto, refractCircle } = require('../miniprogram/services/glass-optics.js');

test('glass samples nearby photo pixels at the rim while keeping the center in place', () => {
  const width = 60, height = 60;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel++) {
    data[pixel * 4] = pixel % width;
    data[pixel * 4 + 1] = Math.floor(pixel / width);
    data[pixel * 4 + 3] = 255;
  }
  const original = Uint8ClampedArray.from(data);
  refractCircle({ width, height, data }, 1);
  const red = (x, y) => data[(y * width + x) * 4];
  const green = (x, y) => data[(y * width + x) * 4 + 1];
  assert.equal(data[3], 0);
  assert.equal(red(30, 30), Math.round(original[(30 * width + 30) * 4] * .86));
  assert.ok(red(56, 30) < 56 * .86 - 8);
  assert.ok(red(3, 30) > 3 * .86 + 8);
  assert.ok(green(30, 56) < 56 * .86 - 8);
  assert.ok(green(30, 3) > 3 * .86 + 8);
  assert.deepEqual(fitPhoto({width:360,height:720}, 1080, 1080), {left:0,top:180,width:360,height:360});
});

test('photo focus opens original at the current swipe index and keeps errors scoped to each photo', () => {
  const file = path.resolve('miniprogram/components/photo-focus/index.js');
  const urls = ['/first.jpg', '/second.jpg'];
  const preview = [], events = [];
  let component;
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    wx:{ previewImage:options=>preview.push(options) }, Component:definition => {component = definition;},
    require:name=>name.includes('motion-behavior') ? {} : require(path.resolve(path.dirname(file),name))
  });
  const view = {
    ...component.methods, properties:{paths:urls,startAt:0}, data:structuredClone(component.data),
    setData(patch,done){Object.assign(this.data,patch);if(done)done();}, triggerEvent(name){events.push(name);}
  };
  component.lifetimes.attached.call(view);
  view.onImageError({currentTarget:{dataset:{path:urls[1]}}});
  assert.equal(view.data.activeError, false);
  view.onPhotoChange({detail:{current:1}});
  assert.equal(view.data.activeError, true);
  view.onImageLoad({currentTarget:{dataset:{path:urls[1]}}});
  assert.equal(view.data.activeError, false);
  view.onOpenOriginal();
  assert.equal(preview[0].current, urls[1]);
  assert.deepEqual(preview[0].urls, urls);
  view.onClose();
  assert.deepEqual(events, ['close']);
});
