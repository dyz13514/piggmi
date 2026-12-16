# Piggymi

Piggymi 是一个供两个人使用的私密微信小程序，也是我和伴侣日常在用的工具。试过一些功能繁杂的应用后，我结合自己的实际需求和身边情侣朋友的反馈，梳理了两个人日常会用到的功能和操作流程，让小程序保持轻量、顺手。

可以分享日常照片、维护共同心愿清单、记录共同回忆，也可以通过头像打开「我们」。支持云端同步，保留独立的本地演示模式。

微信开发者工具导入项目根目录即可。实际运行配置在 `miniprogram/config/runtime.js`；不要清空缓存来切换运行模式。

本地检查需要 Node.js 20 或以上、Python 3。根目录没有需要安装的 npm 依赖；云函数依赖在部署时安装。只有重新生成图片素材时才需要 Pillow。

## 开发入口

```sh
npm run build:cloud   # 将共享领域规则同步到云函数
npm test             # 在本地运行全部自动测试，不连接线上数据库
python3 scripts/check-package-size.py
```

改动 `miniprogram/domain` 或 `miniprogram/data/local-store.js` 后，先构建再测试。构建不会部署云函数，也不会发布小程序。

体积检查脚本的 1.75 MiB 是本项目可调整的源码预估预算，不是 Git 限制，也不是微信实际编译包大小。实际包体以微信开发者工具编译、上传时的校验结果为准。

## 文件导航

| 目录                                                    | 用途                                               |
| ----------------------------------------------------- | ------------------------------------------------ |
| `miniprogram/pages`、`components`、`templates`、`styles` | 页面、组件、共用界面和样式                                    |
| `miniprogram/services`                                | 客户端状态、缓存、媒体、交互与微信能力                              |
| `miniprogram/domain`                                  | 本地与云端共用的业务规则，修改源头                                |
| `cloudfunctions/piggymiApi`                           | 云端身份、事务、媒体权限、天气和通知；domain/data 中包含构建副本           |
| `cloudfunctions/piggymiExport`                        | 记录导出云函数：装配导出模型、生成内嵌照片的 Word 文档；domain/data 同样是构建副本 |
| `assets/avatars`                                      | 动物头像原图与生成记录；小程序使用 `miniprogram/images/pair` 中的小图 |
| `logo.png`                                            | 小程序吉祥物原图，不进入小程序包                                 |
| `tests`                                               | 本地回归测试与数据库替身，分类见目录内 README                       |
| `scripts`                                             | 构建、部署准备、版本上传、素材生成和本地测量                           |
| `docs`                                                | 当前功能、维护、验收和通知说明                                  |

`project.config.json` 是共享项目配置；开发工具自动生成的 `project.private.config.json`、本机临时文件、依赖目录和密钥文件不提交。AppSecret 等凭据通过环境变量提供，不能写进源码。仓库保留云函数构建副本，方便直接导入和部署；修改仍以共享源文件为准。

- [功能与权限](docs/product.md)
- [架构](docs/architecture.md)
- [开发与部署](docs/development.md)
- [人工验收](docs/testing.md)
- [微信通知](docs/notifications.md)
- [本轮清理与备份](docs/cleanup.md)
