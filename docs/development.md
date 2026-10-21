# 开发与部署

## 本地运行

微信开发者工具打开项目根目录，普通编译。当前实际配置是 cloud，环境 ID 以 `miniprogram/config/runtime.js` 和 `cloudbaserc.json` 为准。

需要本地演示时，显式使用 `{ dataMode: 'local', env: '', localTestTools: true }`；仅开发工具允许测试身份，手机与体验版禁止模拟身份。不同模式缓存隔离，不自动迁移，不需要清空任何数据。

从项目根目录运行 `npm run build:cloud`、`npm test` 和 `python3 scripts/check-package-size.py`。测试用本地替身，不消耗云端数据库额度。修改共享规则后必须先构建再测云端路径。

体积检查脚本的 1.75 MiB 是本项目可调整的源码预估预算，不是 Git 限制，也不是微信实际编译包大小。实际包体以微信开发者工具编译、上传时的校验结果为准。

Git 跟踪共享的 `project.config.json`，不跟踪开发工具自动生成的 `project.private.config.json`。后者只保存在本机，首次导入后按需要设置调试选项。`.env`、密钥文件、日志、依赖目录和素材处理缓存同样忽略；AppSecret 等凭据只通过环境变量提供。

## 云函数

目标为当前环境下的 `piggymiApi`，配置见 `cloudbaserc.json`。微信开发者工具右键云函数，选择「上传并部署：云端安装依赖」。仅编译、构建或上传小程序不会更新云函数。

部署后读取函数状态，确认 Active／CodeResult=success；重要改动下载云端代码，与本地关键文件比较。涉及微信 OpenAPI 权限时以开发工具部署为准，不能只凭通用 CloudBase 上传推断微信权限已更新。通知定时器要单独核验微信侧触发器和实际执行记录。

`provision-cloud.cjs` 是特定环境的建表／权限维护工具，可按 `--letters-only`、`--periods-only`、`--checkins-only`、`--updates-only` 执行指定部分。修改数据安全规则或初始化新环境前先检查脚本中的环境和数据库标识；日常功能调整不必重建表。

## 开发版本上传

- `npm run upload:exp -- "版本备注"`：通过已登录的微信开发工具 CLI 上传开发版本，自动递增 `.upload-build`。
- `npm run sync:exp`：先同步云端构建副本，再上传客户端；不会替代云函数部署。
- `npm run watch:exp`：可选监听上传，默认静默 45 秒；仅在明确需要时启动。

CLI 需要开发工具服务端口开启。脚本名称沿用 exp，但上传产物仍是开发版本；在微信后台手动选为体验版、提交审核和正式发布是后续独立步骤。小程序更新就绪后在下次回到前台应用，避免打断编辑。

## 素材与测量

- `export-avatar-thumbnails.py`：从 `images/pair/pig.png`／`rabbit.png` 导出 256×256 小头像。原始两图保留且排除打包；用户原始小猪素材也保留。
- `export-animal-avatars.py`：从 `assets/avatars/originals` 导出新增动物头像的 160×160 RGBA 小图，保留柔和渐变与透明边缘；原图及逐张实际提示词记录在 `assets/avatars/manifest.json`，不进入小程序包。原有小猪／小兔 256×256 小图保持原样。20 张运行小图通过 project.config.json 逐个明确打包，避免动态路径被过滤；大原图不包含在内。
- `generate-ui-icons.py`：生成当前导航与功能图标，需要 Pillow。
- `build-festivals.cjs`：用 Node 的 ICU 生成农历节日表；设备不需要运行农历转换。
- `measure-page-reads.cjs`、`npm run measure:cloud`：纯本地模拟读取量测量，不是实际计费或网络测速。
- `pick-notify-templates.cjs`：按当前微信账号类目挑选通知模板，使用说明见通知文档。凭据仅通过环境变量提供，不写进项目。
