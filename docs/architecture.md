# 架构与维护边界

## 数据路径

原生微信页面／组件 → services → client → domain（本地）或 `piggymiApi`（云端）。两种模式使用相同领域规则。云端异常不会回退到本地保存。

- `miniprogram/domain` 是业务规则源头；`data/local-store.js` 负责状态升级和完整性校验。
- `scripts/build-cloud-function.cjs` 生成 `cloudfunctions/piggymiApi/domain` 与 `data/local-store.js`。这些副本是独立部署包的必要组成，不可当作重复文件删除或单独维护。
- `handler.js` 从可信微信 APPID／OPENID 确定身份，忽略请求体的用户身份。`cloud-store.js` 只装载当前动作所需集合，在事务中校验关系与版本、处理冲突。
- 共享内容和私密心愿始终在服务端过滤。详情、列表、统计、深链接和图片访问需要同样的权限验证。

## 客户端状态

`read-cache`、`cache-patches`、`update-hub` 和页面生命周期协作：保存优先合并响应到缓存，远端变化只使相关主题失效；页面隐藏后停止监听，在途旧账号／旧登录代次结果不得回写。手动刷新需等页面及子组件成功后才反馈成功；失败保留旧内容及草稿。

`presentation-images` 缓存封面等展示图片的本地文件；账号或关系切换要隔离。表单不得因后台更新、相册返回而重置。`dock-visibility` 集中协调多个浮层对底部菜单的隐藏；动画同时遵循用户开关和系统减弱动态效果。

在 PG 模式下，`cloud-poll` 为前台订阅建立 30 秒的同步窗口。互动每 10 秒、其他变更每 15 秒检查一次，写入、重新进入前台、手动刷新和检测到变化时重新激活相应检查。静置后停止检查，缓存最长使用 30 秒，过期后在下次读取时刷新。天气过期只更新显示。传统环境保留原有数据库监听。

## 媒体

普通照片走服务端准备 → 客户端直传 → 服务端确认，持久保存媒体 ID／fileID，临时访问 URL 不作永久数据。服务端验证内容归属及访问权限后才返回图片地址。草稿弃用和内容软删除不等于立即物理删除文件，目前不运行无引用文件永久回收任务。

信件附件走私有媒体文档，压缩后每张不超过 160 KB，最多三张，不生成能绕过解锁的普通存储地址。只对作者或已到期且仍有权限的收件人下发；本机附件缓存要在换账号／退出等边界清理。

## 数据表与安全

表名前缀 `piggymi_`：users、spaces、invitations、wishes、countdowns、moments、memories、media、interactions、habits、checkins、letters、periods。

普通业务数据只允许云函数写入。users 的本人更新流、interactions 的收件人更新流允许受限客户端读取，用于触发重新取数；不能扩大到全部用户或全部互动。media、letters、periods 保持私有；云存储保持 PRIVATE。权限和索引配置见 `scripts/provision-cloud.cjs`，不要为了整理文件而重新运行整套配置。

通知使用事务预留次数和去重标识，再在事务外调用微信，详见 [通知维护](notifications.md)。天气主路径是云端代理，`weather-direct.js` 仍被客户端引用，属于可用的兜底路径，保留。

## 记录导出

`domain/export.js` 通过与页面相同的领域读动作（分页游标循环）装配导出模型，可见性过滤（私密心愿、未到期信件、经期共享）完全复用领域规则，不另设查询。`piggymiExport` 云函数只读快照两个空间的原始行后交给领域层过滤；普通照片从私有云存储按 fileID 下载内嵌，信件照片以数据库中的 base64 解码，单张失败跳过不中断。docx 生成后上传到 `piggymi/exports/{userId}/{选项哈希}.docx`，相同内容选项复用同一路径。导出函数独立于 `piggymiApi`（docx 依赖不进入主 API），超时 60 秒、内存 1024MB，照片上限 240 张、总字节上限 48MB，超限返回可操作的提示而不是中途失败。客户端 `services/record-export.js` 下载后固化到用户目录：PC 微信优先 `saveFileToDisk`，手机一律 `openDocument`（showMenu）预览转发；超过 10MB 时提示转发受限。构建脚本把 domain/data 同步到两个云函数目录，部署前需运行 `npm run build:cloud`。

## 尚有的边界

部分历史列表仍按当前空间装载该类型元数据，未实现完整的数据库侧分页；翻一页也没有海量记录专用随机索引。本地模拟请求数减少不能证明真实账单或手机耗时同比下降。历史调查保留在 [额度排查](cloud-cost-audit.md)。
