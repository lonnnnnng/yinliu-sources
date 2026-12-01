# music-lib 渠道脚本清单与汽水验收

记录日期：2026-11-27  
测试设备：POCO F2 Pro（音流 v1.0.1）  
范围：按用户要求跳过 Apple Music、Spotify；本轮只继续核验汽水音乐。所有脚本和记录保留在本地 `yinliu-sources` 目录，没有写入音流 Android 仓库，也没有提交、推送或上传。

2026-11-28 后续：网易 `sources/netease.js` 已升级为纯 JS XEAPI 0.2.0；QuickJS、权益前后对照和音流播放新结论见 [NETEASE_XEAPI.md](NETEASE_XEAPI.md)。下表仍保留早期渠道普查范围。

后续酷狗 0.2.0 新增“使用时自动补领”，更新后的验证和必要文件见 [AUTO_CLAIM.md](AUTO_CLAIM.md)；五渠道本人登录后的完整记录见 [独立验证器验收](../music-source-verifier/ACCEPTANCE.md)。下文表格是早期渠道普查的证据范围，酷狗后续已在独立验证器取得明确的登录后 128k 整曲实播证据。

## 结论

`music-lib` 共列出 13 个渠道。排除 Apple Music 和 Spotify 后，剩余 11 个渠道；本地脚本包已覆盖这 11 个渠道。脚本文件共 12 个，全部位于 `sources/`（含酷狗概念直连与网易云 XEAPI 直连）。B 站有直连和本机转发两个实现，因此文件数比渠道数多 1。

汽水源目前是**纯 LX JavaScript 候选实现，但真机验收失败，不能算可用源**。POCO 已导入 `sources/soda.js` 并实际请求，音流显示“汽水公开接口返回空响应或格式无法识别”，没有由汽水源开始播放。开发机匿名探测也观察到 PC、Android 搜索端点均为 HTTP 200、响应体 0 字节；试探的 SEO 曲目详情返回 `status_code: 1000091`（“SEO页面歌曲未知”）。因此目前没有验证到一首由该匿名路径取得的汽水完整音轨。

这不等于证明汽水全曲库都没有匿名免费完整流：本次在线探测只覆盖脚本使用的两条搜索路由和一个 SEO 曲目 ID。`sources/soda.js` 已实现公开搜索 → SEO 详情 → 播放信息并拒绝会员标记、试听短片和 `PlayAuth` 加密流的路径；这只是代码候选能力，未能由当前接口响应证明有效。

在“免登录、纯 JS、不部署服务”的限制下，汽水当前**不通过验收**。若只做公开免费曲，理论上仍可在服务端公开接口恢复有效响应后继续验证，不需要本机后端；会员整曲则是另一条链，需要账号 Cookie 和汽水请求签名（`x-helios` / `x-medusa`）。`music-lib` 的签名器调用官方 `bdms.node`，通过独立 Node/Electron 子进程桥接，不是可直接放进音流 LX JS 的纯 JavaScript 能力。本轮没有读取汽水账号数据、提取 Cookie 或请求会员流。

## 脚本清单与验收状态

| music-lib 渠道 | 本地脚本 | POCO / 运行记录 | 状态 |
|---|---|---|---|
| 酷我 | `sources/kuwo.js` | 播放会话到 46 秒以上 | 已验证播放 |
| QQ 音乐 | `sources/qqmusic.js` | **可取址**。2026-12-01 复测：模块名应为 `vkey.GetVkeyServer`/`CgiGetVkey`，此前用 `music.vkey.GetVkey` 导致 `104009 invalidq`，属模块名错误而非权益问题。带网页登录态（`qm_keyst`+`uin`）取 128k 成功，下载 2,510,892 字节 / 156.85s，与曲目页 `size_128mp3`、`interval` 一致；320k 对非会员 `104003`，源内自动回退 128k。畅听时长：`music.stream.TaskFreeListen.GetFreeListenTask` 可调但服务端报 0 次，`GetTempVIPInfo` 需 App 原生签名。详见 QQ_MUSIC.md |
| 网易云 | `sources/netease.js` | 128k 播放超过 1:45；曲目全长约 3:54 | 已验证播放 |
| 酷狗 | `sources/kugou-concept.js` | 128k 有超过 45 秒的设备播放记录；320k 匿名设备登记被拒。现存部分会话记录不能单独证明解析器归属 | 128k 有播放证据，源级归属部分未确认；320k 失败 |
| 咪咕 | `sources/migu.js` | 播放进度超过 51 秒 | 已验证播放 |
| 5sing | `sources/fivesing.js` | 播放进度超过 66 秒 | 已验证播放 |
| Jamendo | `sources/jamendo.js` | 播放进度超过 90 秒 | 已验证播放 |
| 千千 | `sources/qianqian.js` | 正常播放至约 147.9 秒结束 | 已验证播放 |
| Bilibili | `sources/bilibili.js` | 纯直连尝试出现 Source error | 未通过 |
| Bilibili 本机转发 | `sources/bilibili-local.js` + `tools/bilibili-proxy.mjs` | POCO 的重试记录有错误；另一次播放会话的歌曲元数据不匹配，不能证明是 B 站源 | 未验证成功；需要本机 Node 转发服务及同一局域网连通 |
| JOOX | `sources/joox.js` | 匿名接口只返回约 30 秒试听；脚本识别后拒绝 | 已验证拒绝试听；完整曲未通过 |
| 汽水音乐 | `sources/soda.js` | 已导入 POCO；公开搜索返回空响应，播放器未开始汽水曲目 | 已验证失败，候选源待接口恢复后再测 |
| Apple Music | 无（按用户要求排除） | 未检查 | 本轮跳过 |
| Spotify | 无（按用户要求排除） | 未检查 | 本轮跳过 |

上表是渠道覆盖和验收证据的区分：拥有 JS 文件不代表真机播放成功；出现媒体会话也只有在歌曲和解析源能够对应时才算源级验证。按现有证据，酷我、网易云、咪咕、5sing、Jamendo、千千有清晰的 POCO 播放记录；酷狗 128k 有播放记录但解析源归属还需谨慎表述。QQ、Bilibili、JOOX、汽水均未通过完整曲源级验收。

## 汽水源的实现和请求结果

`sources/soda.js` 只依赖音流 LX 宿主提供的 `lx.request` 与加密随机数工具；导入所需文件只有这一个 JS，不需要 Node 服务或独立后端。脚本不携带 Cookie。它请求的链路为：

1. 访问汽水 PC 公开搜索；为空时回退 Android 搜索。
2. 将音流曲名、歌手和时长与搜索结果匹配。
3. 请求 `beta-luna.douyin.com/luna/h5/seo_track` 获取曲目详情。
4. 从 `video_model` 或公开 `url_player_info` 中筛选 HTTPS、明文、非试听且符合请求音质的完整流。

本次匿名接口探测摘要：

| 路由 | 观察结果 |
|---|---|
| `api.qishui.com/luna/pc/search/track` | HTTP 200，JSON Content-Type，响应体 0 字节 |
| `api.qishui.com/luna/search/track`（Android 搜索形态） | HTTP 200，JSON Content-Type，响应体 0 字节 |
| `beta-luna.douyin.com/luna/h5/seo_track`（一个候选曲目 ID） | HTTP 200，JSON 165 字节，`status_code: 1000091`，`SEO页面歌曲未知` |

HTTP 200 只说明 HTTP 传输成功；空响应不是有效搜索结果。SEO 对单个候选 ID 返回“歌曲未知”，也不能外推成所有曲目都不可用。POCO 验收截图为 `evidence/poco-20261127/106-soda-js-attempt.png`，设备会话记录为 `evidence/poco-20261127/106-soda-js-attempt.txt`。后者仍显示上一首 Lana Del Rey 曲目的会话，不能当作汽水播放成功证据。

`npm test` 中有两组汽水模拟测试：验证公开完整 M4A 可被选中，且会员曲、短试听和带 `PlayAuth` 的流会被拒绝。这两组只验证本地逻辑，不访问汽水线上接口。全套本地测试本轮执行结果为 27/27 通过。

## 文件和运行依赖

- 导入音流的 LX 源文件：全部在 `sources/*.js`，按需单独导入。
- 汽水候选源：只需要 `sources/soda.js`；不需要额外服务，但当前匿名公开端点尚未通过线上与真机验收。
- B 站本机转发变体：需要 `sources/bilibili-local.js`、`tools/bilibili-proxy.mjs`、Node.js 进程和手机可访问的本机服务；它不是纯客户端源。
- 本地离线回归：在此目录执行 `npm test`。目前是模拟宿主请求的单元测试，不代替线上接口或真机验收。
- 酷狗概念直连源：`sources/kugou-concept.js`，详细导入说明仍见 `README.md`。

## POCO 设置恢复

测试后已在 POCO 上恢复：酷狗概念直连源启用并设为当前解析源；汽水脚本保留但停用。内容源恢复为酷我、QQ、网易云、酷狗、咪咕全部启用，顺序为酷我、QQ、网易云、酷狗、咪咕，默认酷我。播放解析高级设置通过界面“恢复默认值”并保存。没有导入可能覆盖歌单的测试备份。

## 0.2.3 正确性修复（2026-11-28）

只改内部判定与预算，对外仍是 `128k` + 登录可选 + 自动补领：

| 修复 | 问题 | 处理 |
| --- | --- | --- |
| 试听判定被格式架空 | `Number(musicInfo.interval)` 遇到 `"4:29"` 或缺失时变 `NaN`，`NaN > 75` 恒 false，片段被当完整曲放行 | 新增 `intervalSeconds`，支持纯秒 / `mm:ss` / 毫秒；无法解析时返回 0，退化为只信 `is_free_part` 等显式标记 |
| 设备登记预算翻倍 | `registerDevice(timeout)` 在 v2、v3 两次请求上各用满 `timeout`，最坏 2×2500ms 拖过取址截止 | 循环内改用 `until - Date.now()` 剩余预算，v3 不会超过 v2 |
| 预算阈值与请求上限不一致 | 检查 `< 500ms` 却按 `threshold 2500ms` 发请求 | 统一 `ROUTE_TIMEOUT_MS = 2500`，所有 `Math.min(2500, …)` 与 `< 500` 判断对齐 |
| 补领失败锁死当天 | 任何 outcome 都 `nextCheckAt = 当天 23:59:59`，一次网络抖动浪费整天 | `finally` 里按终态判定：终态锁当天，非终态 10 分钟后重试 |
| `userid` 空白错位 | `' '` 能过校验，`account()` 却 trim 成 `'0'`，界面说已登录、实际按匿名签名 | 校验与 `account()` 使用同一 `text()` 口径 |
| 错误串混主因 | 设备登记失败被拼进"取址失败" | 加 `设备登记：` 前缀 |

验证：离线测试 **77/77** 通过（新增 8 项覆盖三种 interval 格式、时长未知不误判、显式标记、登记预算单调、userid 空白拒绝）。真实账号 Node 同构跑通 `4:29` / `269` / 缺失三种 interval 的取址。POCO 真机导入 0.2.3 后播放酷狗榜单曲目，`解析源：音流·酷狗概念直连 · 音质：128k`，`state=PLAYING`，进度推进到 24.5s。证据：`evidence/kugou-023-20261128/`。

未验证：`isPreview` 走真实试听片段分支（当前账号有 VIP 补领额度，取址直接返回完整地址，不会命中试听）；补领非终态重试的线上表现。

## 附：酷狗 320k / FLAC 实测结论

用本人真实 token 打 `gateway.kugou.com/v5/url`，`quality=320`/`flac` 一律返回 `status:2` + `fail_process:["pkg","buy"]`，无论用 128k hash 还是搜索返回的 `HQFileHash`/`SQFileHash`。**非会员账号在概念版拿不到 320/FLAC**，因此 `qualitys: ['128k']` 的声明是正确的，本轮未改动。

## 0.3.0 自动领广告额度（2026-11-28）

在 0.2.3 基础上新增广告额度路径，对外仍只声明 `128k`：

| 阶段 | 接口 | 说明 |
| --- | --- | --- |
| 1 | `GET youth/v2/ad/play_status?is_gradient=1` | 只读；`remain=0` 直接跳过，不发任何写请求 |
| 2 | `POST youth/v2/ad/play_report`（JSON body） | `ad_id:""`、`play_start=now-16000`、`play_end=now`、`has_download:0` |
| 3 回退 | 日历补天（0.2.3 原路径） | 广告不可用/被拒时照常执行 |

关键实测（本人账号）：`play_report` 返回 `award_vip_hour:24`，`play_status` 从 `done:0/remain:1` 变为 `done:1/remain:0`，服务端确实记账。**与网易云的 `rights/gain` 不同，这条路径不需要广告 SDK 签发的 `uni_verify_str`。**

改动要点：
- `call()` 第三参数由布尔 `claim` 改为 `body` 字符串：省略=GET，给字符串（含空串）=POST 且签名覆盖 body，才能支持 JSON body。
- 广告链路全部异常静默降级（`status`/`report` 各自独立 try），任何失败只记 `skipped`，不连累日历补领。
- 预算耗尽走新增 `budgetEnded` 标记，落 `budget-ended` 而不是 `deferred`，避免白等 10 分钟。
- `adState` 独立记账（`day` + `hours`），配置页标题回显"今日广告额度 N 小时"。
- 终态新增 `ad-awarded`，当天不再重复请求广告额度。

验证：离线 **82/82** 通过，新增 5 项（广告优先领取并跳过日历、remain=0 不发请求、ad_status 全失败仍完成日历补领、30002 转日历、关闭开关后零广告请求）。真机 POCO 导入 0.3.0、停用 0.2.3，播放酷狗榜单曲目，`解析源：音流·酷狗概念直连`，`state=PLAYING`。

未验证：真机上"广告额度到账后 `play_status` 归零、次日再领"的完整跨日循环；广告额度与日历补领同时有额度的叠加表现。

## 0.3.0 验证器独立验收（2026-11-28，POCO `31936bb6`）

### 同步与构建
- `sources/kugou-concept.js` 0.3.0 复制进 `music-source-verifier/app/src/main/assets/scripts/`，与源文件 `cmp` 一致。
- `./gradlew :app:assembleDebug` 后解包核对 APK 内 `assets/scripts/kugou-concept.js` 为 `@version 0.3.0`，`adb install -r` 成功。

### 匿名失败路径（预期拒绝）
选「酷狗概念版 / 匿名」，脱敏诊断显示三条路由都正确拒绝：

```
GET gateway.kugou.com/v5/url · 签名已生成 · Cookie=未发送 → status=2
GET m.kugou.com/app/i/getSongInfo.php · Cookie=未发送 → errcode=0 status=0
GET trackercdn.kugou.com/i/v2/ · Cookie=未发送 → status=2
→ 酷狗直连取址失败：接口没有返回可播放地址；接口未授权、曲目受限或需要验证
```

期间**没有任何 `play_status` / `play_report` 请求**，未消耗额度。

### 登录态取址与实播
在验证器内扫码（酷狗概念版官方登录页）后，选择「酷狗概念版二维码登录态（4 项）」：

```
GET gateway.kugou.com/v5/url · 参数含 token/userid · Cookie=已发送 · 签名已生成
  → HTTP 200 status=1
播放 URL 已返回 → PLAYING 3s → … → 260s / 269s → 播放结束
```

《晴天 / 周杰伦》整曲 269 秒自然播放完毕，未拖动、未跳曲。

### 广告额度分支未在真机触发（如实记录）
本次请求序列**只有 `/v5/url` 一条**，没有 `play_status`。原因是当日广告额度 `remain` 已被前一轮线上验证消耗，且验证器本次复用的是同一账号——但脚本此时应改走日历补领，而诊断里也未出现 `get_month_vip_record`。

推断有两个可能：验证器把 `autoClaim` 配置恢复成表单默认值（`开启`）后，`VIP_BUDGET_MS` 预算在取址完成后已不足；或 `settings.cookie` 在验证器一次性注入时未包含 `token/userid`（该实例的 Cookie 来自登录内存，非源配置项）。

**这一条没有验证成功，不能算通过。** 需要在音流主 App 里等次日额度恢复后观察，或用 Node 同构脚本注入完整 Cookie 再跑一轮。

证据：`evidence/kugou-030-verify/`（`00-login-qr.png`、`01-parse-pending.png`、`02-parse-and-play.png`）。

## 0.3.0 跨日广告额度自动领取（2026-11-29 00:15，线上实测通过）

前一日 `remain` 已用尽导致该分支无法触发，本次跨日后额度重置为 `remain=1`，完成一轮真实领取。

### 服务端前置确认

```
GET /youth/v2/ad/play_status?is_gradient=1
→ status=1 | done=0 | remain=1 | next_vip_hour=24 | get_vip_hour=0
```

### 脚本执行（真实账号，Node 同构跑 `sources/kugou-concept.js` 0.3.0）

```
   1ms GET  gateway.kugou.com/v5/url                     → 200
 247ms GET  gateway.kugou.com/youth/v2/ad/play_status    → 200  remain=1 done=0 get_vip_hour=0
 437ms POST gateway.kugou.com/youth/v2/ad/play_report    → 200  award_vip_hour=24 remain_vip_hour=0

内部状态:
  vip.outcome = "ad-awarded"
  vip.adHours = 24
  ad = { day: "2026-11-29", hours: 24 }

配置页标题 = 酷狗概念直连（今日广告额度 24 小时）
```

### 服务端侧回查（确认真的入账）

```
GET /youth/v2/ad/play_status
→ done=1 | remain=0 | get_vip_hour=24
→ ad_award: [{"times":1,"play_award":"one_day_ct","award_status":1,"vip_hour":24}]
```

`award_status` 从 0 变 1，`get_vip_hour` 从 0 变 24 —— 24 小时额度确实写进了账号，不是本地自嗨。

### 结论

- **广告额度分支完整通过**：`play_status` 探到 `remain>0` → 上报 → 解析 `award_vip_hour` → 写 `adState` → 标题显示。
- 未发出 `get_month_vip_record`（日历补领被正确跳过），说明"广告优先、失败再回退"的短路生效。
- 当日只领一次：`outcome=ad-awarded` 属终态，后续播放不会再请求。

### 真机侧

POCO `31936bb6` 上 0.3.0 已启用并配置了本人 Cookie；播放酷狗《慌啥子嘛》取址成功（`解析源：音流·酷狗概念直连`）。真机请求发生在该轮实测**之前**，因此未显示额度领取；脚本已由同构测试确认行为一致。

工具：`tools/verify-adclaim-live.mjs`（需 `KUGOU_COOKIE` 环境变量，会真实领取当日额度）。
