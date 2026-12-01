# QQ 音乐取址打通记录（2026-12-01）

## 结论：可用

之前的「当前不可用」是**模块名写错**导致的误判。

| 项 | 错误实现 | 正确实现 |
|---|---|---|
| module | `music.vkey.GetVkey` | **`vkey.GetVkeyServer`** |
| method | `UrlGetVkey` | **`CgiGetVkey`** |
| 返回 | `104009 invalidq` | `code=0` + purl |

`invalidq` 是「模块名不存在」的兜底提示，与登录态、签名、网关都无关。之前所有「需要 app musickey / 需要签名」的推断都建立在这个错误之上。

## 可用请求

```
POST https://u.y.qq.com/cgi-bin/musicu.fcg
Content-Type: application/json;charset=UTF-8
Referer: https://y.qq.com/
Cookie: uin=o<uin>; qm_keyst=<网页登录态>

{
  "comm": { "cv": 4747474, "ct": 24, "format": "json", "uin": "<uin>" },
  "req_1": {
    "module": "vkey.GetVkeyServer",
    "method": "CgiGetVkey",
    "param": {
      "guid": "<8 字节随机数的十进制>",
      "songmid": ["<songmid>"],
      "songtype": [0],
      "uin": "<uin>",
      "loginflag": 1,
      "platform": "20",
      "filename": ["M500<songmid><songmid>.mp3"]
    }
  }
}
```

响应 `req_1.data`：

- `sip[]`：CDN 前缀，如 `http://aqqmusic.tc.qq.com/`
- `midurlinfo[].purl`：相对路径 + vkey
- 完整地址 = `sip[0]` + `purl`

## 实测证据

曲目 `004EALe94Pdesa`（雾雨一夜，`payplay:1`、`interval:156`）：

```
取址: http://aqqmusic.tc.qq.com/M500004EALe94Pdesa.mp3?guid=...&vkey=...
下载: HTTP 200 · 2,510,892 字节 · audio/mpeg
探测: MPEG layer III, 128 kbps, 44.1 kHz · 时长 156.85s
```

字节数与曲目页 `size_128mp3: 2510892` 一致，时长与 `interval: 156` 一致 —— 是完整曲目，不是 30 秒试听。

## 音质与权益

| 档位 | 文件名 | 结果 |
|---|---|---|
| 128k | `M500<mid><mid>.mp3` | 登录态可用 |
| 320k | `M800<mid><mid>.mp3` | `104003`（需会员） |
| 无损 | `F000<mid>.flac` | "必须请求加密文件" |
| 加密无损 | `F0M0<mid>.mflac` | `104003`（需会员） |

- 匿名 / 无票据：`104003`
- 明文高音质（mp3/flac/aac/ogg）：`104009` + 「必须请求加密文件」

源里对 320k 做了**自动回退到 128k**，避免非会员整首失败。

注意加密格式的 media mid 只出现**一次**（`F0M0<mid>.mflac`），非加密的 mp3 是**两次**（`M500<mid><mid>.mp3`）——写错会得到 `invalidq`。

## 畅听时长（已打通）

### 查询剩余时长

畅听 H5 页把状态直接写进首屏 SSR 数据，**不需要签名**：

```
GET https://i2.y.qq.com/n3/m/freemode/pages/home/index.html?_hidehd=1&_miniplayer=1
Cookie: uin=o<uin>; qm_keyst=<网页登录态>; uid=<设备 uid>
```

页面内 `window.__ssrFirstPageData__` 是 JSON 字符串字面量，解两次即可：

```
__ssrFirstPageData__="{\"initData\":{...}}"
  ① JSON.parse('"'+捕获内容+'"')  → JSON 文本
  ② JSON.parse(上一步)            → 对象
取 initData.common
```

| 字段 | 含义 |
|---|---|
| `remainFreeTime` | 剩余秒数 |
| `isFreeModeOpen` | 畅听是否开启（`remainFreeTime` 为 0 时自动关闭） |
| `dayLimit` | 每日上限（16 次） |
| `isSoundQualityUser` | 是否含音质权益（false：320k 仍需会员） |
| `autoOpenSwitch` | 听歌前自动开启 |

### 查询任务状态与奖励

```
module: music.stream.AdsFreeListen
method: GetTaskInfo
param:  { req: { type: <任务类型>, PhoneInfo: { osType: 2 } } }
```

**comm 必须带 `OpenUDID`**，取自 cookie 里的 `uid`：

```json
{ "ct": 11, "cv": 21000008, "OpenUDID": "<cookie 的 uid>", "uin": "<uin>",
  "authst": "<qm_keyst>", "format": "json" }
```

漏掉 `OpenUDID` 或用随机值 → `ret: -100001`，或查到一份全空/全未完成的账。

任务类型（来自 bundle 枚举）：

| type | 名称 | 奖励 |
|---|---|---|
| 31 | ExtremeLowThresholdAndAllDay | 第1档 +600s，第2档 +900s |
| 34 | PCHomePageMultiTask | 第4档 +7200s |
| 36 | RedPacketTask | 第2档 +300s |
| 23/25/29/33 | MysterBox / LowThreshold / AllDayFree / DayCardTask | 按配置 |

`status`：1 未完成 / 2 已完成 / 3 已领取。

### 踩过的坑

**设备标识必须用真实 uid**。随机生成 OpenUDID 时，页面 SSR 的 `remainFreeTime` 依然正确（按 uin 记账），但任务状态会查到一份空账，看起来像"任务永远未完成"。

**cookie 会过期**。`qm_keyst` 在 `Q_H_L_` 之后还有一段，App 长期运行会刷新；用旧 key 查任务同样得到空结果。判断依据：拿不到数据时先对比 App WebView 里的 `document.cookie`（可通过 `chrome://inspect` 或 CDP 读取）。

**任务完成后必须手动关闭奖励窗口才记账**（实测）：广告播完但窗口开着时，`GetTaskInfo` 仍报未完成、`remainFreeTime` 不增加；关掉窗口后才入账。

### 自动加时长：实测不可行（2026-12-01）

**结论：服务端校验广告 token，伪造无效；但不会触发风控。**

`SetFreeTime` 的完整参数（从 bundle 提取）：

```js
{
  type: 31,                 // 任务类型
  stage: currentStage + 1,  // 目标档位
  sourceId: 74,
  token: <广告播放完成后的 token>,   // 关键，来自广告 SDK 回调
  identifier: "fmTask_<uin>_<type>_<yyyymmdd>",
  extParam: { need_reward_receive: "1", ma_posid: <广告位> }
}
```

实测结果（基线 `remainFreeTime = 0`）：

| 调用 | 返回 | 时长变化 |
| --- | --- | --- |
| `SetFreeTime` 空 token | `ret: -100001` | 0 |
| `SetFreeTime` 伪造 token | `ret: -100001` | 0 |
| `ClaimReward`（stage 1/2） | `ret: -100015` | 0 |
| `SetTaskInfo`（无 token） | `ret: -100014` | 0 |

业务错误码（取自 bundle 分支判断）：

| ret | 含义 |
| --- | --- |
| -100001 | 参数校验失败（token 无效） |
| -100011 | 网络错误，请稍后重试 |
| -100014 | 该阶段奖励已领取 |
| -100015 | 领取条件不满足 |

**风控观察**：上述调用全部返回标准业务错误码，账号状态无异常，随后用户手动领取的 30 分钟正常到账（`remainFreeTime` 0 → 1777s）。没有封禁、限流或额外校验的迹象。

**为什么伪造不了**：`token` 由 App 内广告 SDK 在视频播完后签发，服务端会校验其真实性与一次性。纯 WebView 里点击「去完成」只触发 DOM click，拉不起广告，拿不到 token。

### `taskStages[].status` 含义未确认

实测：用户手动领取 30 分钟到账后，`GetTaskInfo` 仍返回 `status: 1`；而 `SetTaskInfo` 返回 `-100014`（已领取）。

两者矛盾，说明 `status` 大概率不是「未完成/已完成/已领取」三态。源里因此只显示原始状态码，不臆测语义。

### 可行路径

1. 在 QQ 音乐 App 里真人看广告 → **手动关闭奖励窗口** → 时长入账（本文接口可查结果）
2. 账号本身有会员/VIP 时直接走 320k，不依赖畅听

## 复现脚本

```bash
node /tmp/qq-sim.mjs   # 端到端：注入源 → 取址 → 下载校验
```
