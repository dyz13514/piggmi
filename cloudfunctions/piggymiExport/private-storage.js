const originalDates = {"84efca631de0ef2c9a892acc68d923b5d3015781bca9fd4e0574f3263c417318": "2026-12-09T11:15:19.000Z", "91ca97e77460eadd6a921f7a19dbb11afa644489fa48ba6df6392098b5255cd3": "2026-12-08T04:51:07.000Z"};
const bucket = 'piggymi';
function storage(env) {
  const base = 'https://' + env + '.api.tcloudbasegateway.com/v1/storages/object/';
  const prefix = 'cloud://' + env + '.' + bucket + '/';
  function path(value) {
    const key = value.startsWith(prefix) ? value.slice(prefix.length) : value;
    if (!key.startsWith(bucket + '/') || key.split('/').some(x => !x || x === '.' || x === '..')) throw Error('Invalid storage path');
    return key.split('/').map(encodeURIComponent).join('/');
  }
  async function request(route, method = 'GET', data, mime = 'application/json') {
    const response = await fetch(base + route, {
      method, redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + process.env.CLOUDBASE_APIKEY, 'Content-Type': mime },
      body: Buffer.isBuffer(data) ? data : JSON.stringify(data)
    });
    if (!response.ok) throw Error('Private storage ' + response.status);
    return response;
  }
  async function sign(key, seconds = 900) {
    const response = await request('sign/' + path(key), 'POST', { expiresIn: seconds });
    return (await response.json()).fullSignedURL;
  }
  return {
    async prepare(key) {
      const response = await request('upload/sign/' + path(key), 'POST', {});
      return { uploadUrl: (await response.json()).fullUrl, fileID: prefix + key };
    },
    async downloadFile({fileID}) {
      const response = await request(path(fileID));
      return {fileContent: Buffer.from(await response.arrayBuffer())};
    },
    async uploadFile({cloudPath, fileContent}) {
      await request(path(cloudPath), 'POST', fileContent, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      return {fileID: prefix + cloudPath, url: await sign(cloudPath)};
    },
    async getTempFileURL({fileList}) {
      const results = [];
      for (let i = 0; i < fileList.length; i += 8) {
        results.push(...await Promise.all(fileList.slice(i,i+8).map(async fileID => {
          try { return {fileID, status: 0, tempFileURL: await sign(fileID)}; }
          catch { return {fileID, status: -1}; }
        })));
      }
      return {fileList: results};
    },
    async listDirectoryFiles(directory) {
      const files = [];
      const prefix = directory.slice(bucket.length+1);
      for (let offset = 0; ; offset += 100) {
        const response = await request('list/' + bucket,'POST',{prefix,offset,limit:100});
        const {objects,hasNext} = await response.json();
        for (const obj of objects) {
          const name = obj.name.split('/').pop();
          if (obj.name !== name && obj.name !== prefix + name) continue;
          files.push({Key:directory + name, Size:obj.metadata.size, LastModified:originalDates[require('node:crypto').createHash('sha256').update(directory + name).digest('hex')] || obj.updated_at});
        }
        if (!hasNext) return files;
        if (!objects.length) throw Error('Storage pagination failed');
      }
    },
    async deleteFile(keys) {
      for (const key of keys) await request(path(key),'DELETE');
    },
    async getTemporaryUrl(items) {
      return Promise.all(items.map(async x => ({url:await sign(x.cloudPath,x.maxAge)})));
    }
  };
}
module.exports = {storage};
