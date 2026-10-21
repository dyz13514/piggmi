// Values use the mini-program's 750rpx canvas. At 375pt, 2rpx is approximately 1pt.
// Generous content corners and rounded controls preserve the app's soft character.
const tokens = Object.freeze({
  'radius-small':'16rpx', 'radius-inner':'24rpx', 'radius-control':'40rpx',
  'radius-card':'48rpx', 'radius-feature':'56rpx', 'radius-sheet':'60rpx', 'radius-pill':'999rpx',
  'text-caption':'22rpx', 'text-secondary':'24rpx', 'text-body':'28rpx',
  'text-section':'32rpx', 'text-heading':'36rpx', 'text-editor':'40rpx', 'text-title':'52rpx',
  'space-half':'4rpx', 'space-1-half':'12rpx', 'space-1':'8rpx', 'space-2':'16rpx', 'space-3':'24rpx', 'space-4':'32rpx',
  'space-5':'40rpx', 'space-6':'48rpx', 'page-gutter':'36rpx', 'touch-target':'88rpx'
});
const designStyle=Object.entries(tokens).map(([key,value])=>`--${key}:${value}`).join(';')+';';
module.exports={tokens,designStyle};
