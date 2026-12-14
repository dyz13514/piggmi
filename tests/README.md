# 回归测试

在项目根目录运行 `npm test`。当前所有 `*.test.cjs` 都由该命令执行；不要在 tests 目录内运行，也不要为了整理目录移动文件后漏改测试入口。

| 范围 | 主要文件前缀 |
| --- | --- |
| 账号、空间、配对与隐私 | account-lifecycle、spaces、store、profile-access、pairing-refresh |
| 内容、照片、位置、心愿 | content、moments-memories、journal、cloud-media、photo-upload、record-location、wish |
| 心情、打卡、天气、经期 | custom-moods、mood、checkins、daily、weather、period |
| 缓存、刷新、动效和页面生命周期 | background-refresh、read-cache、save-cache、event-updates、pull-refresh、home-layout、ui |
| 云端与通知并发 | cloud-backend、cloud-client、database-cost、notify、notify-concurrency |
| 封面、信件、计划和重温 | couple-features、couple-feature-pages、cover-presentation |
| 记录导出 | export、record-export |

`helpers.cjs` 提供稳定时钟和编号，`cloud-fixture.cjs` 提供数据库与微信能力替身。两者被多套测试及测量脚本引用，保留。部分相似名称分别测试领域层、云端适配器和页面生命周期，不是重复用例。

测试不连接真实云数据库，也不向微信发送真实消息；通过不代表双手机验收完成。
