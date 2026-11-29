# 音流解析源脚本包

可导入音流的 LX JavaScript 解析源统一放在 [`sources/`](sources/)。本地最新版本：**网易云 XEAPI 直连 0.4.1、酷狗概念直连 0.3.0**。本文于2026-11-29核对当前源码、产物与验收记录；作者：long。

这两个源在音流的QuickJS宿主内运行，由手机直接请求对应平台，不需要部署music-lib、KuGouMusicApi或Node服务。搜索、歌单和曲目元数据由音流内容源提供，JS脚本负责播放地址解析。单文件可运行不代表所有账号、曲目和音质都能取得完整音轨。

需要获取本人登录配置时，可使用[音乐源验证器0.1.1测试版](https://github.com/lonnnnnng/yinliu-sources/releases/tag/verifier-v0.1.1)：支持网页登录、酷狗概念版扫码、“复制网页配置”和“复制酷狗配置”。[发布源码与说明](tools/music-source-verifier/README.md)保留登录、复制和播放验证能力，不包含自动领奖实现；APK使用开发证书签名，新复制按钮尚未完成真机点击验收。

## 当前版本与能力

| 项目 | 网易云 XEAPI 直连 | 酷狗概念直连 |
| --- | --- | --- |
| 当前版本 | **0.4.1** | **0.3.0** |
| 导入文件 | [sources/netease.js](sources/netease.js) | [sources/kugou-concept.js](sources/kugou-concept.js) |
| 宿主能力 | `wy / musicUrl` | `kg / musicUrl` |
| 声明音质 | `128k`、`320k`、`flac` | `128k` |
| 登录凭据 | 本人有效 `MUSIC_U` | 本人概念版 `token`、`userid` |
| 匿名行为 | 使用EAPI，部分曲目可完整取址；VIP样本可能只返回试听 | 有匿名设备登记与公开回退，已有多数受限样本未取到地址 |
| 登录播放 | 使用XEAPI，取决于当前账号和曲目权益 | 使用概念版直连，取决于当前账号和曲目权益 |
| 现有补领逻辑 | 返回试听后尝试领取免费听时长，再重取地址 | 已增加广告额度路径，并保留日历补领回退 |
| 音质回档 | 默认允许，严格模式可拒绝低于请求码率的结果 | 高档尚无成功样本，未向宿主声明 |

免费听时长、概念版会员期限和完整黑胶/其他会员身份是不同权益。已有账号样本在VIP曲上只取得128k，不应写成所有非会员账号的永久音质上限。

### 能力与登录依赖对照（实测数据）

**一句话**：两个源的取址在匿名下都不完整；自动领额度、播放 VIP 独占曲**必须填登录信息**。

| 能力 | 酷狗概念直连（`kg`） | 网易云 XEAPI 直连（`wy`） |
| --- | --- | --- |
| 匿名接入（不填 Cookie） | 能导入、能自动登记设备 | 能导入，走匿名 EAPI |
| 匿名能否取址 | **基本不行**：实测 `/v5/url` 返回 `status=2` 无地址；仅公开兜底对少数免费曲可能有效 | **部分可以**：免费曲 / 无版权限制曲能放完整音轨 |
| 登录后取址 | ✅ `status=1` | ✅ 走 XEAPI |
| VIP 独占曲完整播放 | ✅（受账号权益限制） | ✅（受账号权益限制） |
| 声明音质 | 仅 `128k` | `128k` / `320k` / `flac` |
| 实际可达音质 | mp3 128kbps（已测非会员账号上限） | 128k mp3 / 320k mp3 / FLAC（按曲目权益回档；20 首样本中 9 首升档） |
| 匿名能否自动领额度 | ❌ | ❌ |
| 登录后自动领额度 | ✅ 广告额度（实测一次 24 小时）+ 日历补天（单轮≤3 天） | ✅ 广告免费听（实测一次约 30 分钟，`claimTimes` 可限次） |
| 试听片段拒绝 | ✅（`intervalSeconds` 支持纯秒 / `mm:ss` / 毫秒） | ✅（`preview()` 判定） |
| 降档处理 | 报错交宿主换源，不静默降级 | 默认降级放行，可开 `strictQuality` 严格校验 |

### 各源必填 / 建议填

| 源 | 必填 | 建议填 | 格式 |
| --- | --- | --- | --- |
| 酷狗 | `token`、`userid` | `KUGOU_API_MID`、`dfid`（成对） | `token=…;userid=…;KUGOU_API_MID=…;dfid=…` |
| 网易云 | `MUSIC_U` | — | `MUSIC_U=…` 或只填值（脚本会自动补前缀） |

酷狗的 `MID` / `dfid` 建议显式填写：留空时只在当前脚本会话内复用，重启后会重新登记设备；填入已配对的标识能避免重复登记，也降低被风控标记的概率。填 `dfid` 时必须同时填与它配对的 `MID`，否则配置保存会被拒绝。

两边的配置页均已用【必填】/【建议填】/【登录后生效】标注每项作用与留空后果。

### 登录态缺失时会发生什么

- **酷狗**：`autoClaim` 在 `!token || userid === '0'` 时直接返回，不发出任何领奖请求；取址只剩公开兜底，多数 VIP 曲失败。
- **网易云**：匿名走 EAPI，VIP 曲只返回试听；`autoClaim` 不触发，报错文案提示"请配置本人登录态"。
- 两边的补领**都只在登录态下生效**，这是设计上的硬约束，不是配置遗漏。

### 网易云 0.4.1

- X25519、AES-GCM及gzip由打包的纯JS实现处理，播放源无需WebView；仍依赖音流提供HTTP、随机数、字节工具和计时器。
- 对试听标记、无效或明显偏短时长、错误曲目和低于128k的结果进行检查。
- 源内已接入“试听后查询权益、尝试领取、重新取址”的处理。现有代码直接调用领取业务，没有广告播放器或真实播放完成回调；不能称为“后台真实播放完广告”。
- 领取结果按接口成功标志记录；随后会查询余额，但**余额净增加尚不是判定领取成功的必需条件**。这项缺口仍存在，本轮文档更新没有修改领取实现。
- `strictQuality`默认关闭：请求高音质而平台只返回128k时可以继续播放。实际URL返回音流后，界面仍可能显示请求档位；标签不能替代实际码率或编码检查。
- 严格模式当前按码率阈值判断，不能当作FLAC编码格式的完整鉴定。

维护源码、历史协议验证和样本记录见 [NETEASE_XEAPI.md](NETEASE_XEAPI.md)。

### 酷狗概念直连 0.3.0

- 当前只声明标准128k；已有本人登录账号的完整曲目播放记录，320k/FLAC在已测样本未取得地址。
- 保留本人设备登记、配对设备标识复用及旧宿主缺少曲目参数时的精确元数据补查。
- 0.3.0在原有日历补领基础上增加广告额度分支。代码区分两种结果；现有记录报告一次广告额度为24小时，不能外推每个账号、每天都获得相同奖励。
- 日历分支检查今天起7天的空缺，一轮最多补3天，已有记录跳过、额度不足即停，并重新查询日历确认。广告额度记录与日历天数不是同一计量单位。
- 仅当宿主实际调用取址时才可能运行补领；启动App、打开配置或命中缓存不保证触发。内存状态不等于跨进程永久去重，没有App退出后的后台定时任务。

版本变化及日历历史记录见 [AUTO_CLAIM.md](AUTO_CLAIM.md)，最新同构执行记录见 [ACCEPTANCE.md](ACCEPTANCE.md)。

## 导入与登录配置

在音流“设置 → 播放解析源”右上角点 **URL 导入**，粘贴下表任一链接即可；也可以从文件导入。导入后启用所需源，并在音源配置中填写本人凭据；内容来源也需要启用对应平台。

每个渠道给两条地址，内容完全相同（已用 SHA-256 核对）：

- **GitHub raw**：官方直连，国内网络可能不稳定
- **gh-proxy 加速**：`https://gh-proxy.com/` 前缀拼接，国内更快；第三方中转，可用性不由本仓库保证

### 完整渠道清单（12 个源）

| 渠道 | raw.githubusercontent.com | gh-proxy 加速 |
| --- | --- | --- |
| 网易云 XEAPI 直连 0.4.1 | `https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/netease.js` | `https://gh-proxy.com/https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/netease.js` |
| 酷狗概念直连 0.3.0 | `https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/kugou-concept.js` | `https://gh-proxy.com/https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/kugou-concept.js` |
| QQ 音乐 | `https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/qqmusic.js` | `https://gh-proxy.com/https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/qqmusic.js` |
| 酷我音乐 | `https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/kuwo.js` | `https://gh-proxy.com/https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/kuwo.js` |
| 咪咕音乐 | `https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/migu.js` | `https://gh-proxy.com/https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/migu.js` |
| 千千音乐 | `https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/qianqian.js` | `https://gh-proxy.com/https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/qianqian.js` |
| 哔哩哔哩音频直连 | `https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/bilibili.js` | `https://gh-proxy.com/https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/bilibili.js` |
| B 站本机转发（需本机服务） | `https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/bilibili-local.js` | `https://gh-proxy.com/https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/bilibili-local.js` |
| 5sing | `https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/fivesing.js` | `https://gh-proxy.com/https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/fivesing.js` |
| JOOX | `https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/joox.js` | `https://gh-proxy.com/https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/joox.js` |
| Jamendo | `https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/jamendo.js` | `https://gh-proxy.com/https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/jamendo.js` |
| 汽水音乐（候选，未验收） | `https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/soda.js` | `https://gh-proxy.com/https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/soda.js` |

> 只有网易云与酷狗概念版经过本项目真机验收并接入自动领额度。其余 10 个是协议候选源，是否可用以 [ACCEPTANCE.md](ACCEPTANCE.md) 的渠道表为准；汽水目前真机验收失败，不能算可用源。

### 固定版本 / 立即拿到新版

raw 链接有约 5 分钟 CDN 缓存。要锁定版本或跳过缓存，用 jsDelivr 并带 commit：

```
https://cdn.jsdelivr.net/gh/lonnnnnng/yinliu-sources@<commit>/sources/netease.js
https://cdn.jsdelivr.net/gh/lonnnnnng/yinliu-sources@<commit>/sources/kugou-concept.js
```

本条 commit 可用 `7161a69`（README 补充提交）；源文件在该 commit 未变动，内容与 `main` 一致。

### 登录所需凭据

| 平台 | 登录播放所需 | 可选设备信息 |
| --- | --- | --- |
| 网易云 | Cookie中的 `MUSIC_U` 键值 | 沿用本人有效Cookie中的设备字段 |
| 酷狗概念版 | `token`、`userid` | 本人已配对的 `KUGOU_API_MID`／MID与dfid |

酷狗手动设置dfid时需同时提供配对MID；未配置时自动生成的设备信息只在当前脚本会话复用，重载可能重新登记。凭据由音流配置保存，不应嵌入分发脚本或提交仓库。

没有登录态也能导入源，但不代表VIP样本可播；登录成功也不等于全部曲库与音质获授权。`NeteaseCloudMusicApiEnhanced/scripts/vip-auto`是另外一套Node命令行工具，不是手机导入源的运行依赖。

## 已知限制：配置页标题可能显示“未登录”

**即使输入框已回填Cookie，配置对话框标题仍可能显示“未登录”。这是编辑实例的状态缺失，不能用这个标题判断账号是否实际登录失效。**

当前音流配置编辑页使用独立runtime，关闭自动恢复旧配置。宿主先调用脚本的`showConfigView()`生成标题和字段，再把已保存值覆盖到字段中；脚本闭包没有同步得到这些值，标题也没有重新计算。播放实例的配置恢复是另一条流程。

酷狗标题只使用本地状态，其中“今日广告额度”表示本会话记录的已领取小时数，**不是实时剩余时长**。把旧Cookie交给编辑实例也不会自动带回另一个播放实例的额度快照。

### 如果修改音流，会影响上游洛雪LX源吗？

**可以设计成不改变旧源协议，但不能把任意改法都称为无影响。**本轮确认的方向是：

- 旧源继续收到无参数配置回调；普通`request/musicUrl`、HTTP、计时器、加密和字节协议保持原样。
- 增加由脚本明确选择的新能力，让配置回调在生成视图前读取当前源的已保存值副本；副本只读，不提供存储写入口。
- 保留独立编辑实例，不在开页时隐式执行`onSave`；只有用户保存且脚本接受后才持久化。
- 原有脚本不接入新能力时行为保持原样，因此其动态标题也不会自动修复。新能力属于音流扩展，不能要求上游LX宿主已支持。

**不建议直接把编辑页的`restoreConfiguration`改成true。**当前恢复过程先执行脚本配置handler与`onSave`；旧配置已过期、格式错误或保存回调拒绝时，可能连修复表单都打不开，也可能额外触发网络请求。

音流已支持异步`onSave`；之前文档把同步保存当作限制并不准确。但在保存回调联网，会影响播放实例加载时的配置恢复，也可能增加延迟，不能只按“支持Promise”就认定无副作用。

本轮将候选变化仅应用在内存中的真实preload，**9组Node VM离线对照通过**，覆盖普通解析、HTTP/计时器/MD5、旧无参数回调、异步保存、无效配置修复、只读快照与两种配置返回方式。未修改音流Android源码，未执行Android接线或QuickJS真机回归，不能承诺全部第三方源零回归。详细方案见 [DESIGN_NOTES_TITLE.md](DESIGN_NOTES_TITLE.md)。

## 验证记录与边界

| 项目 | 记录中的结果 | 证据边界 |
| --- | --- | --- |
| 网易0.2.0播放基线 | 真实音流QuickJS离线8/8；原版《National Anthem》连续约230秒自然结束 | 历史播放基线，不代表最新所有分支已重验 |
| 网易0.3.0领取 | 开发记录报告同账号多次成功，并有源归属隔离的播放截图 | 项目证据目录尚缺这批领取的完整独立余额前后记录；截图只证明播放 |
| 网易0.4.1 | 文档记录70/70离线测试、三档配置和验证器样本实播 | 高档正式音流长期整曲、余额归零后真机自然触发补领仍未验收 |
| 酷狗0.3.0播放 | 验证器《晴天》269秒连续自然结束 | 该轮没有观察到广告补领请求，不计作真机领取成功 |
| 酷狗0.3.0新增额度 | 11月29日00:15开发记录含真实账号Node同构执行与服务端回查，报告新增24小时 | 不是手机QuickJS自然触发；长期跨日循环和两类额度叠加未验证 |
| 配置上下文候选方案 | 本轮9/9离线对照通过 | 仅内存原型，未安装或改造Android宿主 |

接口成功字段、实际余额增加、当前会员身份和整曲播放应分别核对。单次成功不能推导不限次数、永久续期或所有账号通用。各渠道历史详情及其他源清单见 [ACCEPTANCE.md](ACCEPTANCE.md)。

### 离线兼容性核对

```zsh
node tools/verify-config-context-compat.mjs
```

该工具只读音流当前preload，使用虚构脚本、配置和模拟网络，在内存中对比候选协议；不会运行音乐平台领奖或改写音流文件。项目原有离线源回归入口为`npm test`，历次通过数量应对应各版本验收记录，不能直接作为本轮结果。

## 来源和许可

接口与播放协议参考`guohuiyuan/music-lib`、`MakcRe/KuGouMusicApi`及已记录的网易接口实现。独立实现、上游来源和第三方依赖说明见 [THIRD_PARTY.md](THIRD_PARTY.md)，许可证见 [LICENSE](LICENSE)。
