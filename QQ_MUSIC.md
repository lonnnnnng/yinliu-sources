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

## 畅听时长（未完全打通）

找到的接口（都在 `music.stream.TaskFreeListen` 模块）：

| 方法 | web 登录态结果 |
|---|---|
| `GetFreeListenTask` | `code=0`，`{taskType:0, remainingListens:0, msg:"default task"}` |
| `GetNewFreeListenSongPlayUrl` | `code=104500`，`{url:"", num:0, remainingTimes:0, endTs:0}` |
| `GetTempVIPInfo` | `code=10006`（需 App 原生签名） |
| `GetFreeModeInfo` | `code=10006`（需 App 原生签名） |

`AdsFreeListen`、`FreeModeVipDispatchSvr` 等模块名均返回 `500003`（不存在），正确的是 `TaskFreeListen`。

**判断**：浅层查询可调且返回结构正确，但服务端对当前账号报 **0 次畅听**；精确的剩余时长查询（`GetTempVIPInfo`）需要 App 端的原生签名环境，纯 HTTP 拿不到。

实测账号 `1105744725` 的 App 数据库 `UserInfo_table` 为 `isVip=0`、`green_vip_reclaim=0`，即**非会员**，只能走广告畅听。这与「320k 返回 104003」一致。

## 复现脚本

```bash
node /tmp/qq-sim.mjs   # 端到端：注入源 → 取址 → 下载校验
```
