const statusFilters = [
  { value: 'pending', label: '未实现' },
  { value: 'wanted', label: '想做' },
  { value: 'preparing', label: '准备中' },
  { value: 'fulfilled', label: '已实现' },
  { value: 'all', label: '全部状态' }
];
const statusValues = statusFilters.map(item => item.value);
function matchesStatus(record, status = 'all') {
  return status === 'all' || (status === 'pending' ? record.status !== 'fulfilled' : record.status === status);
}
module.exports = { statusFilters, statusValues, matchesStatus };
