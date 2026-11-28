# 第三方协议参考

本目录脚本是直接调用音乐平台客户端接口的独立 LX JS 适配器，没有链接或嵌入两个项目的运行时代码。

网易云 0.2.0 另外参考 [api-enhanced](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced/tree/23d9e9d7ee5dfeccfc3b15916ccd9da1f76d3ea4) 的 XEAPI、密钥注册和权益查询协议（MIT），并嵌入下列纯 JS 库。没有嵌入该服务的 Node 运行时，也无需部署服务。

| 依赖 | 固定版本 | 许可与用途 |
| --- | --- | --- |
| `@noble/curves` | 1.9.7 | MIT，X25519 |
| `@noble/ciphers` | 1.3.0 | MIT，AES-ECB/PKCS7、AES-GCM |
| `@noble/hashes` | 1.8.0 | MIT，HMAC-SHA256 |
| `fflate` | 0.8.2 | MIT，gzip、UTF-8 |
| `esbuild` | 0.28.2 | MIT，仅本机构建，不随源运行 |

前四项与 api-enhanced 许可全文保存在 `licenses/netease/`，并附于最终 `sources/netease.js`。依赖由锁文件固定；首次获取使用 `npm install --ignore-scripts`。协议改编及本目录自有代码继续适用 AGPL-3.0。

- [`guohuiyuan/music-lib`](https://github.com/guohuiyuan/music-lib)，本次检查的 HEAD `7c384c2`，AGPL-3.0。参考酷狗概念版 `appid/clientver`、`/v5/url` 参数与签名、匿名 Tracker 回退和音频元信息校验。
- [`MakcRe/KuGouMusicApi`](https://github.com/MakcRe/KuGouMusicApi)，本次检查的 HEAD `786fe07`，MIT。参考概念版 `platform=lite` 请求身份、歌曲播放 URL 参数以及 `/register/dev` 的请求格式。

平台接口可能变化。参考这些协议不表示酷狗授权、认可或保证第三方播放器调用，也不保证登录、设备登记或每首曲目当前可用。
