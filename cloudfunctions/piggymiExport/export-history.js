const { DomainError } = require('./domain/errors.js');
const { isValidDate } = require('./domain/calendar.js');

const fileNamePattern = /^(?:(all|(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2}))-)?[0-9a-f]{64}\.docx$/;
const actions = new Set(['history.list', 'history.download', 'history.delete']);

function exportName(name) {
  const match = typeof name === 'string' && fileNamePattern.exec(name);
  if (!match || match[0] !== name) return null;
  const [, prefix, startDate, endDate] = match;
  if (startDate && (!isValidDate(startDate) || !isValidDate(endDate) || startDate > endDate)) return null;
  return { name, dateScope: !prefix ? 'legacy' : startDate ? 'range' : 'all',
    range: startDate ? { startDate, endDate } : null };
}

function exportDirectory(userId) {
  return `piggymi/exports/${userId}/`;
}

async function manageExports(getStorage, userId, { action, name }) {
  const directory = exportDirectory(userId);

  if (action === 'history.list') {
    const objects = await getStorage().listDirectoryFiles(directory);
    return {
      items: objects.flatMap(item => {
        if (typeof item.Key !== 'string' || !item.Key.startsWith(directory)) return [];
        const file = exportName(item.Key.slice(directory.length));
        if (!file) return [];
        return [{ ...file, size: Number(item.Size) || 0, modifiedAt: Date.parse(item.LastModified) || 0 }];
      })
        .sort((a, b) => b.modifiedAt - a.modifiedAt || a.name.localeCompare(b.name))
    };
  }

  if (!actions.has(action) || !exportName(name)) {
    throw new DomainError('INVALID_INPUT', '请选择一份有效的导出文件。');
  }

  const path = directory + name;
  const storage = getStorage();
  if (action === 'history.delete') {
    await storage.deleteFile([path]);
    return { deleted: true };
  }

  const [file] = await storage.getTemporaryUrl([{ cloudPath: path, maxAge: 900 }]);
  if (!file || typeof file.url !== 'string' || !file.url.startsWith('https://')) {
    throw new DomainError('DOWNLOAD_UNAVAILABLE', '暂时无法生成下载链接，请刷新列表再试。');
  }
  return { url: file.url };
}

module.exports = { exportDirectory, manageExports };
