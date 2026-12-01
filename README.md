# 音流解析源脚本

可导入音流的 LX JavaScript 解析源，全部位于 [`sources/`](sources/)。脚本在音流的 QuickJS 宿主内运行，由手机直接请求各平台，不需要部署 music-lib、KuGouMusicApi 或 Node 服务。

**当前版本**：网易云 XEAPI 直连 **0.4.1** · 酷狗概念直连 **0.3.0**

搜索、歌单和曲目元数据由音流的内容源提供，JS 只负责播放地址解析。单文件能运行不代表所有账号、曲目和音质都能拿到完整音轨。

---

## 快速开始

1. 音流「设置 → 播放解析源」右上角点 **URL 导入**（也可文件导入）
2. 粘贴下面任一链接，导入后启用
3. 打开音源配置，填入本人凭据
4. 内容来源里也启用对应平台

### 网易云
```
https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/netease.js
```
### 酷狗
```
https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/kugou-concept.js
```

国内网络不稳定时，给链接加 `https://gh-proxy.com/` 前缀（第三方中转，可用性不由本仓库保证）。

raw 链接有约 5 分钟 CDN 缓存。要锁版本或跳过缓存，用 jsDelivr 带 commit：

```
https://cdn.jsdelivr.net/gh/lonnnnnng/yinliu-sources@<commit>/sources/netease.js
```

---

## 两个源的差异

| | 网易云 XEAPI 直连 0.4.1 | 酷狗概念直连 0.3.0 |
| --- | --- | --- |
| 宿主能力 | `wy / musicUrl` | `kg / musicUrl` |
| 声明音质 | `128k` `320k` `flac` | 仅 `128k` |
| 登录凭据 | 本人有效 `MUSIC_U` | 本人概念版 `token` `userid` |
| 匿名能否取址 | 部分可以（免费曲/无版权限制曲完整） | 基本不行（`/v5/url` 返回 `status=2`） |
| 登录后取址 | ✅ | ✅ |
| 自动领额度 | ✅ 广告免费听（一次约 30 分钟） | ✅ 广告额度（一次约 24 小时）+ 日历补天 |
| 降档处理 | 默认放行，`strictQuality` 可拒绝 | 报错交宿主换源，不静默降级 |

**匿名下拦截自动领额度、VIP 独占曲取址**是设计上的硬约束，不是配置遗漏。

### 必填项

| 源 | 必填 | 建议填 | 格式 |
| --- | --- | --- | --- |
| 网易云 | `MUSIC_U` | — | `MUSIC_U=…` 或只填值（脚本自动补前缀） |
| 酷狗 | `token` `userid` | `KUGOU_API_MID` `dfid`（成对） | `token=…;userid=…;KUGOU_API_MID=…;dfid=…` |

酷狗填 `dfid` 时必须同时填配对的 `MID`，否则保存被拒绝。留空设备标识时只在当前脚本会话复用，重启会重新登记。

除去这两项，两个源的配置页都有 **账号检测**：输入 `检测`/`check`/`probe` 再点保存，会在对话框内显示登录态、会员到期时间、免费听余额与实际档位实测。检测只读，不领任何额度，也不写配置。

---

## 免费听 ≠ 会员

这是最容易误解的一点：

| 权益 | 决定什么 |
| --- | --- |
| 免费听时长（看广告领的） | VIP 曲**能否播完整**（versus 30 秒试听） |
| 黑胶会员 | **给多高码率**（128k / 320k / FLAC） |

实测样本：免费听生效时 VIP 曲能播满 230 秒，但仍是 mp3 128k；只有会员有效才会升到 320k/FLAC。领了时长还是 128k，通常就是会员过期了，不是脚本降档。

---

## 已知限制

**配置页标题不显示登录态。** 音流配置编辑页使用独立 runtime 且关闭自动恢复旧配置，脚本 `showConfigView()` 时拿不到已存 Cookie，动态标题只会恒定显示旧状态。已改为固定显示源名，登录态交给上面的「账号检测」。

**补领只在宿主实际取址时触发。** 启动 App、打开配置、命中缓存都不会触发。内存状态不是跨进程持久去重，没有 App 退出后的后台定时任务。

**领取成功判定有缺口。** 网易云按接口成功标志记录，随后查询余额，但余额净增加还不是判定成功的必需条件。详见 [NETEASE_XEAPI.md](NETEASE_XEAPI.md)。

**酷狗 320k/FLAC 尚无成功样本**，因此未向宿主声明。非会员账号实测上限为 mp3 128k。

**酷我不声明 FLAC**：web 明文取址路径对 `br=flac` 一律回落 128k mp3，匿名与登录账号实测一致。0.2.0 起只声明 `128k`/`320k`。

**QQ 音乐 128k 可用**：模块名是 `vkey.GetVkeyServer`（不是 `music.vkey.GetEVkey`），
之前判定「不可用」全部源于模块名写错导致的 `104009 invalidq`。带网页登录态即可取到完整 128k
地址；320k 与非加密无损对非会员返回 `104003`，源内自动回退 128k。

**QQ 音乐畅听时长可查**：畅听 H5 页把状态写在首屏 SSR 数据里，取 cookie 请求该页即可读到
`remainFreeTime`；任务奖励查询走 `music.stream.AdsFreeListen.GetTaskInfo`，其 comm 必须带
cookie 里的 `uid` 作为 `OpenUDID`。看广告必须用 App 内的广告 SDK，外部无法代替。
详见 [QQ_MUSIC.md](QQ_MUSIC.md)。

**酷我畅听（看广告换时长）只记账、不解锁音质**：接口可调（H5 变体不需要 `kw_sign`），领取返回 30 分钟且按 uid 累计，服务端确实记账（`info` 带 `sid`+`loginUid` 能读回截止时间），但 `switches` 响应不含播放 token，取址码率与匿名完全一致。0.3.0 起配置页只读展示该状态，并注明对本源无效。详见 [KUWO_FREEMODE.md](KUWO_FREEMODE.md)。

**单一账号 + 199 天累计记录的样本**，不应外推为所有账号每天都能拿到相同奖励。

---

## 全部渠道

只有网易云与酷狗概念版经过真机验收并接入自动领额度。其余为协议候选源，可用性以 [ACCEPTANCE.md](ACCEPTANCE.md) 渠道表为准。

| 渠道 | 文件 | 状态 |
| --- | --- | --- |
| 网易云 XEAPI 直连 0.4.1 | [`netease.js`](sources/netease.js) | 真机验收通过 |
| 酷狗概念直连 0.3.0 | [`kugou-concept.js`](sources/kugou-concept.js) | 真机验收通过 |
| QQ 音乐 0.4.0 | [`qqmusic.js`](sources/qqmusic.js) | 可取址；畅听时长/任务可查 |
| 酷我音乐 0.3.0 | [`kuwo.js`](sources/kuwo.js) | 可取址；未做整曲验收 |
| 咪咕音乐 | [`migu.js`](sources/migu.js) | 候选 |
| 千千音乐 | [`qianqian.js`](sources/qianqian.js) | 候选 |
| 哔哩哔哩音频直连 | [`bilibili.js`](sources/bilibili.js) | 候选 |
| B 站本机转发（需本机服务） | [`bilibili-local.js`](sources/bilibili-local.js) | 候选 |
| 5sing | [`fivesing.js`](sources/fivesing.js) | 候选 |
| JOOX | [`joox.js`](sources/joox.js) | 候选 |
| Jamendo | [`jamendo.js`](sources/jamendo.js) | 候选 |
| 汽水音乐 | [`soda.js`](sources/soda.js) | 真机验收失败 |

---

## 音乐源验证器

配套的 Android 工具，用来在真机上验证登录态、复制 Cookie 配置、实测播放地址：

**[下载 音源验证 3.0.0](https://github.com/lonnnnnng/yinliu-sources/releases/tag/verifier-v3.0.0)**（正式证书签名，可直接覆盖升级 1.0.x / 2.x / 3.x）

- 支持网页登录、酷狗概念版扫码；「登录 / 重读 / 复制」三个动作放在标题行
- **不内置任何解析源**：只保留「获取最新源」，加载后显示源 URL，可与本仓库直接比对
- 页签式平台切换（酷我 / 网易云 / 酷狗 / QQ / 咪咕），**每个平台一份独立状态**
- 深色模式（跟随系统 / 浅色 / 深色）
- 播放器：可拖动进度条、暂停 / 继续、从头开始
- 未加载解析源时禁用搜索与取址；未选曲目时禁用取址
- 详见 [验证器说明](tools/music-source-verifier/README.md)

---

## 验证状态

| 项目 | 结果 | 边界 |
| --- | --- | --- |
| 离线测试 | 82/82 通过 | 覆盖两个源的取址、拒绝与边界分支 |
| 网易 0.2.0 播放基线 | 真实音流 QuickJS 离线 8/8；原版《National Anthem》约 230 秒自然结束 | 历史基线 |
| 网易 0.4.1 档位 | 20 首样本中 9 首升档成功 | 高档长期整曲未验收 |
| 酷狗 0.3.0 播放 | 验证器《晴天》269 秒连续自然结束 | 该轮未观察到补领请求 |
| 酷狗广告额度 | 真实账号 Node 同构 + 服务端回查，报告新增 24 小时 | 非手机 QuickJS 自然触发；跨日叠加未验证 |

接口成功字段、实际余额增加、当前会员身份和整曲播放应分别核对。单次成功不能推导不限次数、永久续期或所有账号通用。详细记录见 [ACCEPTANCE.md](ACCEPTANCE.md) 与 [AUTO_CLAIM.md](AUTO_CLAIM.md)。

```zsh
npm test                              # 离线源回归
node tools/verify-config-context-compat.mjs   # 配置上下文协议对照
```

---

## 来源和许可

接口与播放协议参考 `guohuiyuan/music-lib`、`MakcRe/KuGouMusicApi` 及已记录的网易接口实现。独立实现、上游来源与第三方依赖见 [THIRD_PARTY.md](THIRD_PARTY.md)，许可证见 [LICENSE](LICENSE)。

其他文档：[KUWO_FREEMODE.md](KUWO_FREEMODE.md)（酷我畅听调研与实测）· [NETEASE_XEAPI.md](NETEASE_XEAPI.md)（网易协议与维护记录）· [AUTO_CLAIM.md](AUTO_CLAIM.md)（自动补领版本历史）· [ACCEPTANCE.md](ACCEPTANCE.md)（各渠道验收）· [DESIGN_NOTES_TITLE.md](DESIGN_NOTES_TITLE.md)（配置页状态限制与 LX 源兼容性评估）
