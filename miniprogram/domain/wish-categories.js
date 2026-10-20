const categories = [
  { value: 'gift', label: '想要的礼物' },
  { value: 'place', label: '想去的地方' },
  { value: 'food', label: '想吃的' },
  { value: 'together', label: '想一起做' },
  { value: 'other', label: '其他' }
];
const categoryValues = categories.map(item => item.value);
const categoryFilters = [{ value: 'all', label: '全部' }, ...categories];
function categoryLabel(value) { return (categories.find(item => item.value === value) || categories[categories.length - 1]).label; }
module.exports = { categories, categoryValues, categoryFilters, categoryLabel };
