# 第三方协议参考

本目录包含直接调用音乐平台客户端接口的 LX JS 适配器及独立 Android 宿主。协议、算法和部分实现参考下列项目；没有启动其 Go/Node 服务。

- [`guohuiyuan/music-lib`](https://github.com/guohuiyuan/music-lib)，本次检查的 HEAD `7c384c2`，AGPL-3.0。参考五平台播放接口、网易 EAPI、QQ vkey、咪咕音频校验，以及酷狗二维码、概念版参数/签名、设备登记和 Tracker 回退。
- [`MakcRe/KuGouMusicApi`](https://github.com/MakcRe/KuGouMusicApi)，本次检查的 HEAD `786fe07`，MIT。参考概念版 `platform=lite` 请求身份、歌曲播放 URL 参数以及 `/register/dev` 的请求格式。

平台接口可能变化。参考这些协议不表示酷狗授权、认可或保证第三方播放器调用，也不保证登录、设备登记或每首曲目当前可用。

- 本机只读参考 `/Users/long/Documents/CodexProjects/yinliu` 五平台搜索字段及 LX 预加载接口；该仓库未改动。
- AndroidX / Media3（Apache-2.0）、OkHttp（Apache-2.0）、Kotlin 协程（Apache-2.0）、ZXing（Apache-2.0）由 Gradle 声明依赖；许可证随各依赖发布。
- `KugouQrLogin.kt` 与设备登记参考 KuGouMusicApi（MIT）：Copyright (c) 2023 MakcRe。其许可允许使用、复制、修改、合并、发布、分发、再许可及销售，但须保留许可和版权声明；软件按“现状”提供，不作保证。

2026-11-27 QQ 协议补充核验了第一方公开页面 [QQ 网页播放器](https://y.qq.com/n/ryqq_v2/player) 和其公开构建：`https://y.qq.com/ryqq/js/player.chunk.5f77f581e6c2238815ce.js`、`https://y.qq.com/ryqq/js/vendor.chunk.ef7c4b48b7b99ac2c352.js`。独立脚本只实现已核验的请求字段和兼容签名；没有把官网 vendor/安全 SDK 打包进 App。设备诊断测试会在官网登录 WebView 中调用当时已加载的官网模块，保留其原本的签名和加密，作为对照。

网易云诊断补充阅读了 [NeteaseCloudMusicApiEnhanced/api-enhanced](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced/tree/23d9e9d7ee5dfeccfc3b15916ccd9da1f76d3ea4) 的公开协议实现（2026-11-27）：`util/request.js`、`util/crypto.js`、`module/login_status.js` 和 `module/register_xeapikey.js`。它提供加密 header 和 XEAPI 的候选对照；未将该仓库运行时代码或 XEAPI 打包进此 App。账号 WEAPI 测试的加密实现依照本机 music-lib 已有代码，不需要部署该 Node 服务。

2026-11-28 增量：新增 `runner/netease-free-listen.js` 只读权益查询与 XEAPI 播放诊断，协议改编自上述固定版本的密钥注册、XEAPI 加解密和免费听状态模块，使用手机 WebCrypto 的 X25519/AES-GCM/HMAC派生与 gzip 解压。上游 MIT 许可保存于 `app/src/main/assets/vendor/api-enhanced-LICENSE`；本次克隆源码位于兄弟目录 `NeteaseCloudMusicApiEnhanced`，未启动 Node 服务。

`app/src/main/assets/vendor/crypto-js-4.2.0.js` 来自 npm `crypto-js@4.2.0` 官方包，用于 AES-ECB/PKCS7 与 HMAC-SHA256。MIT 许可位于同目录 `crypto-js-LICENSE`；脚本 SHA-256 `ee02257ffbaf0a9b481c7039b0f3bb20c360c9674fe4be8b38ae709b2ea59bbe`。获取时未执行包安装脚本。广告展示、真实点击/停留与平台回调由用户安装的网易云官方 App 9.6.35 完成，不含第三方广告 SDK 或模拟领奖实现。

2026-11-28 后续纯 JS 迁移：`scripts/netease.js` 升级为 XEAPI 0.2.0，嵌入 `@noble/curves@1.9.7`、`@noble/ciphers@1.3.0`、`@noble/hashes@1.8.0` 和 `fflate@0.8.2`，均为 MIT。完整许可位于脚本末尾及兄弟目录 `yinliu-sources/licenses/netease/`。构建和源代码由 `yinliu-sources/src/netease/` 维护；纯 JS 源不依赖这里的 CryptoJS/WebCrypto 历史 helper。新版的手机内脱敏热载工具为 `tools/live-netease-purejs.mjs`，旧 WebView 对照改用 `tools/fixtures/netease-eapi-0.1.0.js`，防止覆盖后失去 EAPI 基线。

## 2026-11-29 发布副本

本目录是验证器0.1.1独立发布源码。网易适配器保留XEAPI编解码、只读权益和播放；酷狗适配器保留登录后的取址和设备登记。自动奖励领取实现及独立广告实验模块未包含。上方时间段描述原研究阶段，发布能力以本段及README为准。网易可编辑源码与依赖锁文件位于adapters/，生成bundle嵌入第三方许可。
