# 网易云 XEAPI 纯 JS 源

更新日期：2026-11-29，北京时间。作者：long。当前版本：0.4.1。

> 当前源已含自动领取分支并声明128k/320k/flac；下方0.2.x、0.3.0章节保留历史阶段，不代表当前完整状态。当前统一说明与验证边界见[README](README.md)。本轮仅修正文档，没有重新领取或改变生产脚本。

## 使用与范围

导入只需要 **`sources/netease.js`**。它在音流现有 QuickJS 中运行，手机直连网易接口，无需 WebView、Node 服务、API 中转或额外部署。当前单文件78,666字节，SHA-256：

`3696e273dc4508773a90528cbe79eed107978f5b0619f78c8d9be35bcda9595f`

在“设置 → 播放解析源”从文件导入，启用源，并在“音源配置”填写本人网易云 Cookie。在“内容来源”启用网易云，可搜索其歌曲。Cookie 中有 `MUSIC_U` 时使用 XEAPI；留空或没有 `MUSIC_U` 时使用匿名 EAPI。账号值只发往网易第一方接口，不嵌入交付文件。

当前声明 **128k、320k、flac**，默认允许实际回档；界面请求档位不一定等于真实音质，严格模式也不能替代编码格式鉴定。搜索、歌单和内容元数据由音流宿主负责，JS源负责`wy/musicUrl`。

当前源有直接领取接口调用，但没有广告展示或播放完成回调，不能描述为后台真实观看。领取结果按业务标志记录，尚未把独立余额净增长作为成功必需条件。免费听权益不等同完整会员，也不保证所有曲目、所有音质；真机自然触发补领仍有未验证项。

## 实现

- X25519、AES-GCM/ECB-PKCS7、HMAC-SHA256：固定版本 noble 纯 JS 实现。
- gzip、UTF-8：fflate 的同步浏览器分支及纯 JS fallback；无 DOM、Worker、DecompressionStream 依赖。
- 随机数：音流 `lx.utils.crypto.randomBytes`（宿主 SecureRandom）；不使用 `Math.random` 生成密钥。
- 注册：`interface3.music.163.com/api/bsr/sk/get`，只传设备 Cookie，校验响应 HMAC 后读取密钥。
- 登录播放：`/xeapi/song/enhance/player/url/v1`；二进制响应采用音流实际支持的 `binary:true`。
- 响应拒绝试听、未知/明显偏短时长、错误歌曲 ID、业务失败和低于 128000 bit/s 的音轨。登录 XEAPI 失败不静默回退匿名 EAPI。
- 0.2.1 起，登录态遇到试听/时长不足时会先查一次 `/api/ad/homepage/free/tab/extend/v2` 免费听权益：额度大于 0 则立刻重取一次地址（刚领到的分钟数常要重取才进完整曲），仍不足才报“只返回试听或时长不完整（免费听剩余 N 分钟，到期 YYYY-MM-DD HH:mm）”。配置页回显最近一次真实读数，源内只读不领。
- 每次 HTTP 最多 10 秒，一次操作总预算 25 秒；超时取消并忽略迟到回调。密钥最多在当前 JS 实例复用 30 分钟，异常后下次重新注册。切换账号清空会话且拒绝旧账号的迟到结果。
- 压缩输入最多 512 KiB，解压结果最多 1 MiB，验证 gzip 长度与 CRC；损坏数据不能被当成成功。

导入和保存/恢复配置不发网络请求。音流按导入实例保存 Cookie，重新导入会生成新的实例，可能需要重新配置。自动登记的本地设备标识和加密会话只在当前脚本实例内保留。共用客户端提供只读 `queryRights()`/同步 `rightsStatus()`，供独立验证器诊断；源配置界面只回显最近一次读数，不新增查询按钮，也不会代替用户观看广告或提交领取。

## 必要文件

| 文件 | 用途 | 手机导入必需 |
| --- | --- | --- |
| `sources/netease.js` | 最终单文件产物，含第三方许可全文 | 是 |
| `src/netease/index.js` | 音流事件、配置、已验证档位 | 否，维护源码 |
| `src/netease/client.js` | 注册、XEAPI/EAPI、只读权益查询及播放校验 | 否，维护源码 |
| `src/netease/codec.js` | 无浏览器依赖的 XEAPI 编解码 | 否，维护源码 |
| `tools/build-netease.mjs` | 固定依赖打包、许可、体积/外部依赖检查 | 否，构建工具 |
| `package.json`、`package-lock.json`、`licenses/netease/` | 确定性依赖与许可；不需克隆其他服务才能重建 | 否，构建所需 |
| `test/netease-reference.mjs`、`test/netease-xeapi.test.mjs` | Node/OpenSSL 独立互通与错误分支测试 | 否，离线验收 |
| `tools/build-netease-probe.mjs` | 生成实际 QuickJS 离线探针和手机热载模块 | 否，验收工具 |
| `test/fixtures/netease-quickjs-probe.js` | POCO 音流内的 8 项离线验收，完成后停用 | 否，不是播放源 |
| `../music-source-verifier/tools/live-netease-purejs.mjs` | 原手机会话内热载、脱敏查询、手机内 Cookie 中转 | 否，不是部署服务 |

构建与测试：

```zsh
npm ci --ignore-scripts --no-audit --no-fund
npm run build:netease
npm test
npm run probe:netease
```

构建时若旁边存在独立验证器目录，会同步 `app/src/main/assets/scripts/netease.js`。未安装新验证器 APK，未重启其原会话。旧 `netease-free-listen.js` 和 CryptoJS 仅保留作 WebView 历史对照，不是新源运行依赖；旧热载工具改为读取固定 EAPI 0.1.0 样本。

## 2026-11-28 验证记录

设备：POCO F2 Pro，Android 16，已安装音流 1.0.1。

1. **本地 57/57 测试通过**：运行音流真实 preload 的隔离 VM，没有 WebCrypto/TextEncoder/TextDecoder/URL/fetch；OpenSSL 独立校验 C/S/R、X25519/GCM、注册签名和普通/gzip 响应。覆盖解压边界、坏 CRC/PKCS7、账号切换、密钥过期、超时取消、试听/短音轨/低码率/错误曲目拒绝及匿名 Cookie 隔离。Node VM 测试本身不等同于 QuickJS。
2. **音流实际 QuickJS 8/8 离线验收通过**：相同生产 bundle、手机内虚构账号和固定响应，校验密码学向量、gzip、配置不联网、取址与会话复用、试听拒绝；没有真实网络请求。
3. **同账号、同曲权益对照**：《National Anthem / Lana Del Rey》，网易 ID `16593584`。时长归零时，纯 JS XEAPI 返回试听并拒绝。官方 App 新一次真实广告要求“点击落地页停留 8 秒”，实际进入京东七鲜落地页并停留超过 8 秒，返回后关闭追加广告；没有购买、登录推广站点或安装推广 App。
4. 广告后独立权益查询：`rightsRemainingTime=1751302` ms（约 29 分 11 秒），`rightsEndTime=1795805270344`；同曲纯 JS XEAPI 返回 `230533 ms / 128000 bit/s`，无试听标记。该结果由新纯 JS 模块取得，非旧 WebCrypto helper。
5. **音流源归属排查**：首次目标曲播放曾自动回退酷狗，随后自动缓存；这次不算网易源成功。临时停用酷狗后，另一个 3:36 版本已由网易源实播。原版复测又命中旧音频缓存，因此临时重命名本轮生成的那一份酷狗测试缓存，以触发网易重新取址。之后原版页面明确显示“音流·网易云 XEAPI 直连 · 128k”、总时长 3:50，持续超过 2:25，无拖动跳转。自然结束和最终恢复状态见下方最终记录。

证据目录：`evidence/netease-xeapi-20261128/`。`03-probe-import.png` 为实际 QuickJS 8/8；`rights-expired.json`/`play-expired.json`、`rights-after-ad.json`/`play-after-ad.json`为权益前后；`08-original-xeapi.png`、`09-original-progress.png`为隔离网易源原版播放。`04-play-start.png`是被排除的酷狗回退，`05-isolated-start.png`是缓存命中，不能引用为网易联网取址成功。

尚未验证：其他账号、长时间后台/断网重连、高音质、全部曲库、音频指纹/人工听觉一致性。时长归零时 `status` 仍可能为 `UNLOCK`，不能仅凭状态文字判断权益有效，需结合数值与实际播放结果。服务端接口可变，本轮成功不保证永久可用。

本次实现和材料均在独立源/验证器目录，未改动或上传音流仓库。

## 最终验收与设备状态

原版 3:50 音轨从播放器 READY/播放状态（`1795803811180`）到 `ENDED=4`（`1795804041909`）经过 **230729 ms**，与接口返回 230533 ms 相符；期间没有拖动或人为跳曲，随后才记录 `auto_next_dispatched`。结合 `08-original-xeapi.png` 的解析源标识和 `09-original-progress.png` 的 2:25 进度，确认原版由网易源取得地址并自然播放完毕。证据为 `playback-events.json`；`10-end-check.png` 已是自然结束后的下一轮，不能把图上的 0:17 当成原曲结束进度。

验收后已暂停播放，恢复本轮临时重命名的酷狗测试缓存，重新启用酷狗 0.2.2。当前默认解析源为网易 XEAPI 0.2.0，网易和酷狗正式源均启用，离线探针停用；网易内容源启用并设为默认，原酷狗内容源保留启用。登录配置已通过重新打开密码配置框确认保存。截图见 `11-final-sources.png`。

手机临时剪贴板已清空，本次 ADB WebView 转发已关闭；验证器仍为原 PID 7869，没有重新安装或重启。新源与验证器 assets 副本 SHA-256 一致，语法检查、57 项源回归、验证器五渠道回归和历史 WebView XEAPI 互通测试均通过。未进行新 Android APK 构建/安装，因为本轮只更改独立 JS 与测试工具。音流仓库 `git status --short` 在前后均为空，本轮未提交、推送或上传。

## 0.2.1 权益衔接（离线完成，未做线上领奖）

本次只改 `src/netease/client.js`、`src/netease/index.js`、`tools/build-netease.mjs` 与测试，没有新增网络调用，也没有让源参与广告流程。`sources/netease.js` 已重建并同步到验证器 assets。

| 层次 | 结果 |
| --- | --- |
| `npm test` | 58/58 通过（新增 4 项：试听三种形态各查到真实余额并报出剩余分钟、额度已到账时自动重取一次即得完整地址、`rightsStatus()` 只读快照） |
| 拒绝逻辑 | 权益仍为 0 时只重取一次即报错，不发第二次权益查询；匿名试听文案仍提示先配置登录态 |
| 时间格式 | 到期时间用 `new Date(ms + 8h)` + `getUTC*` 手写，不依赖 QuickJS 未必具备的 `Intl` |

未验证：真机音流内“先领奖、再播放同一首”的自动生效，以及刚过零点的到期边界。源不可能自己看广告，广告必须在官方 App 或 `:adprobe` 独立验收工具里真实完成；之后回到音流重新播放即可生效。

## 0.4.1 音质档位实测（2026-11-28）

本轮样本表明，请求档位与返回音质存在差异，账号和曲目权益可能影响结果；不能将单账号结果推广为所有账号的固定上限。

同一账号、同一协议、只改请求参数，实测（接口字段 `br` 与真实音频 `ffprobe` 双重核对）：

| 曲目类型 | 请求 `standard` | 请求 `exhigh` | 请求 `lossless`/`hires`/`jymaster` |
| --- | --- | --- | --- |
| 非会员账号下的 VIP 曲（fee=1/8） | mp3 128kbps | mp3 **仍 128kbps** | mp3 仍 128kbps |
| 免费 / 无版权限制曲（fee=0，或版权放开的热门曲） | 有时直接给 **FLAC 845kbps** | **mp3 320kbps** 或 FLAC | FLAC |

- 20 首随机样本统计：`standard` → 17 首 mp3/128k、3 首 FLAC；`exhigh` → 6 首 mp3 320k、11 首 128k、3 首 FLAC。也就是说请求 320k 能让约 45% 的曲目真正升到 320k 或 FLAC。
- 反例样本：`1901371647`（孤勇者）不登录也能拿 FLAC；`16593584`（National Anthem）任何档位都只给 128k mp3。
- `encodeType`（`mp3`/`flac`）、旧接口 `/api/song/enhance/player/url?br=`（128000/192000/320000/999000）都不改变结果：服务端只按 `level` 与权益回档。
- 下载接口 `/api/song/enhance/download/url/v1` 在非会员下三个档位全部无地址。

### 因此 0.4.1 的改动

- 声明三档：`128k` / `320k` / `flac`（`level` 分别为 `standard`/`exhigh`/`lossless`）。
- 新增配置项 `strictQuality`（默认**关闭**）：关闭时请求 320k 但只给 128k 仍按 128k 播放（能听优先）；开启时报错让音流换源（追求标签准确）。
- 低于 128k 一律拒绝，不当作成功。
- `resolve()` 的 `summary` 增加 `requested` 与 `actualBitrate`，便于核对真实档位。

离线测试 70/70 通过，新增 6 项覆盖 320k/flac 请求、降级放行、严格校验拦截与低于 128k 拒绝。

### 真机验证（验证器 `com.lonng.musicverify`，POCO `31936bb6`）

- `flac` 档 + 曲目 `1901371647` → 解析成功并开始播放（`正在播放 16s / 256s`），账号 Cookie 走 `interface3.music.163.com` 候选。
- `flac` 档 + VIP 曲 `16593584` → 同样解析出地址（服务端降为 128k mp3），验证了"请求高档、实际回档"的降级路径。
- 证据：`evidence/netease-quality-20261128/01-flac-request-flac-playback.png`、`02-vip-song-flac-request-degraded.png`。
- 音流主 App 侧：导入 0.4.1 后显示 `当前 / 启用 / v0.4.1`，配置页出现"严格档位校验（开启/关闭）"。

### 未验证 / 边界

- 320k/flac 在音流播放器中的**长期稳定播放**未做整曲验收（验证器已播到 16s 起步）。
- 账号升级为黑胶/SVIP 后各档位上限会变（本账号当前非会员），需重新采样。
- "免费听额度"（广告时长）与音质是两套独立权益：额度只影响**能不能播**，不影响**给多高码率**。

## 0.3.0 播放时自动补领免费听时长（2026-11-28）

产物：`sources/netease.js`，74,442 字节，SHA-256 `00a0aa8a974eac931db4df8df0d2f093dd724d2d8439f2a1b255056d223a3000`。旧版保留在 `sources/archive/netease-0.2.1.js`。

### 行为变化

0.2.x 遇到只返回试听的情况只查一次权益然后把“去 App 看广告”写进错误信息。0.3.0 在源内直接补领：

1. 取址失败于 `preview()` 判定（`freeTrialInfo`/`freeTrial`/时长为 0/明显短于 `interval`）。
2. 读 `/api/ad/homepage/free/tab/extend/v2`；已有额度则先立刻重取一次地址。
3. 仍不足时按配置领取：`/api/ad/get` 取当前广告位广告 → 解析 `extJson.contextInfo.req_id`、`generalRightsInfo`（`rightsGainMethod` 等）→ `POST /api/ad/listening/rights/gain`（`reqParam`）。
4. 领取成功后 300 ms 重取地址，再复查一次权益；仍不足才报错，并在文案里写明“已自动领取 N 分钟”或具体失败原因。

配置项：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `cookie` | 空 | 网易云 Cookie；`MUSIC_U` 存在才走 XEAPI 与自动补领 |
| `autoClaim` | 开启 | 遇试听自动补领 |
| `claimTimes` | 1 | 每次播放最多领取次数（0–5，0 等同关闭）；同一账号 3 秒冷却 |

匿名（无 `MUSIC_U`）不领取，直接提示配置登录态。

### 历史协议实测记录（登录态，同一账号）

2026-11-29整理时，以下多次领取结果来自此前开发记录；项目evidence目录尚未找到该批独立余额前后原始报告。播放截图不能代替领取到账证据，也不能从30次样本推导无限次或永久有效。

- 每次领取 `gainFlag=true`、`gainRightsDuration=30`、`rightsUpperLimit=false`；连续 30 次累计 +900 分钟，服务端未出现次数上限。
- 没有 `X-antiCheatToken` 时同样领取成功（`+30 分钟`）。因此即使音流宿主不允许请求易盾域名 `ac.dun.163yun.com`，源内的降级路径仍然可用；拿到 token 时会按客户端行为带上。
- 领取后立即重取地址即可拿到完整音轨，无需重新进入播放页。

### 真机验证（POCO F2 Pro `31936bb6`，音流 1.0.1）

1. `文件导入` 导入 `netease-0.3.0.js` → 列表出现 `当前 / 启用 / v0.3.0`，提示“已加载 音流·网易云 XEAPI 直连；能力=wy:128k”。
2. `音源配置` 粘贴 `MUSIC_U`（842 字符）保存成功，配置页显示自动补领“开启”、次数“1”。
3. **归属隔离**：停用旧 `v0.2.0` 与酷狗 `v0.2.2`，只留 0.3.0；播放《心动一半 / Gareth.T》，播放器页显示 `解析源：音流·网易云 XEAPI 直连 · 音质：128k`，媒体会话 `state=PLAYING`，地址来自新源而非兜底。
4. 证据：`evidence/netease-autoclaim-20261128/01-play-before-isolation.png`、`02-isolated-source-play.png`。
5. 验收后恢复酷狗源启用，旧 `v0.2.0` 保持停用，0.3.0 为默认解析源。

### 未验证

- 额度归零后在真机自然触发“领取并重取”。当前账号免费听额度约 19 小时，`preview()` 分支不会被命中；该分支由 64 项离线测试（含请求序列、参数、失败文案断言）与 Node 同构纯 JS 通道的实数领取覆盖。
- 音流宿主对 `ac.dun.163yun.com` 的可达性（不可达时走无 token 降级，已实测可用）。
- 高音质：本条描述0.3.0当时仅声明128k；当前0.4.1已声明三档，实际结果见上方0.4.1章节。
