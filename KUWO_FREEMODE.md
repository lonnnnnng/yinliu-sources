# 酷我「看广告换畅听时长」调研与实测记录

记录时间：2026-11-30 · 对照 `酷我音乐接口分析文档.md`（JADX 静态分析，v12.2.6.0）

## 结论先说

| 问题 | 结论 |
| --- | --- |
| 领取接口能否纯 JS 调用 | **能**，走 H5 变体，不需要 `kw_sign` |
| 领取是否按账号记账 | **是**，按 `loginUid` 累计 `useCount`，换 uid 从 1 重算 |
| 领取是否需要真实 adToken | **不需要**，`token: "default"` 即可通过 |
| 领取是否在服务端真实记账 | **是**，`info` 带 `sid`+`loginUid` 能读回 `status`/`endTime` |
| 领取是否真正解锁音质 | **未生效**，取址码率与匿名完全一致 |
| 单次时长 / 上限 | 30 分钟 / 连续 32 次未见上限 |

## 两套接口，只有 H5 能用

文档记录的原生变体要 `kw_sign`，实测直接拒绝：

```
GET  /openapi/v1/user/freemium/lastCount
→ {"code":-1002,"msg":"miss sign or timestamp param"}
```

`kw_sign` 由 native `libkpk.so`（`KwToolJNI.UrlSign`）计算。该库 4.8MB、已 strip、内嵌 OpenSSL，
静态还原成本高。进一步确认：**H5 页面自己也不签名**，它通过 `get_kw_sign` 桥回原生：

```js
getKwSign: function(t) {
  return xh({...t, bodyString: ih(t.bodyString||{}), action:"get_kw_sign"})
}
```

但 H5 的那组接口地址本身不校验签名，可以直接调：

```
GET  /openapi/v1/user/freeMode/h5/info
GET  /openapi/v1/user/freeMode/h5/lastCount
GET  /openapi/v1/user/freeMode/h5/text
POST /openapi/v1/user/freeMode/h5/switches
```

公共参数仍需 `kw_timestamp` 与 `srcType=cyp&apiv=1`。

## 实测数据

### 领取（真实账号 uid 483618716）

```
POST /openapi/v1/user/freeMode/h5/switches
{"loginUid":483618716,"status":1,"extraTime":"0","token":"default","type":4,"rewardArray":[]}

→ code 200
  singleTime 30, useCount 1, endTime = now + 1800000
```

连续调用 32 次（测试 uid）：`useCount` 1→32，`endTime` 每次 +30 分钟，**未触发任何上限**。
换新 uid 后 `useCount` 回到 1，证明状态按 uid 记账而不是按 IP 共享。

### `info` 能读回，但必须带 `sid` 与 `loginUid`

早前误判过"状态读不回"，原因是查询时漏了这两个参数。补上后状态正常返回：

```
GET /openapi/v1/user/freeMode/h5/info
    ?srcType=cyp&apiv=1&uid=<uid>&sid=<sid>&loginUid=<uid>&kw_timestamp=<ms>
→ {status: "1", endTime: 1796033133662, singleTime: "30"}
```

缺 `sid`/`loginUid` 时服务端只回空壳（`status: 0, endTime: 0`），
不要据此判断"没记账"。`lastCount` 同理会返回 `num`（剩余可领次数，实测 40）。

### 取址码率完全不变

真实账号、畅听已生效状态下，同一首歌（rid 474678847）：

| 请求 | 匿名 | 登录（畅听中） |
| --- | --- | --- |
| `br=128kmp3` | 128 mp3 | 128 mp3 |
| `br=320kmp3` | 320 mp3 | 320 mp3 |
| `br=flac` | **128 mp3** | **128 mp3** |

## 断在哪

```
看广告 → adToken → switches → endTime → 取址带 token → 完整音质
                                          ↑
                                    这里没有 token 可带
```

`switches` 响应只有 `endTime`/`useCount`/`singleTime`，**不返回任何播放 token**。
而文档描述的 app 侧取址是：

```
nmobi.kuwo.cn/mobi.s?f=kuwo&q=<DES加密+libkpk.so处理后的密文>
明文参数里含 token / timestamp
```

用明文直接请求该路径得到 `code 4011 parameter error`。也就是说：
**要让畅听状态真正生效，必须能构造 app 侧那条加密请求，仍然回到 `libkpk.so`。**

## 对本源的影响

`sources/kuwo.js` 走 `mobi.kuwo.cn/mobi.s?f=web` 明文路径：

- 128k / 320k 正常
- `br=flac` 一律回落 128k mp3，**与账号权益无关**

因此 0.2.0 起**不再声明 flac**：保留只会让用户选了必失败。宿主会按声明的 320k 取最佳可用档。

## 已实现

`claimRights` action（`sources/kuwo.js`）：

- uid 优先取配置项 `uid`，其次从 Cookie 的 `uid`/`userid` 解析
- 无 uid 直接拒绝，不发任何请求
- 服务端回 `-1002` 时明确提示需要 `kw_sign`
- `endTime` 缺失时不报成功
- 与播放路径完全解耦（音流的 request 事件固定是 `musicUrl`）

配置页会展示服务端记账的状态（0.3.0 起）：打开配置页时若已有 uid，
只读查询 `info` + `lastCount`，显示"畅听中/截止时间/剩余可领次数"，
并在末尾写明"该记账只在本源之外生效，本源取址码率不受它影响"。

验证器真机结果：

```
HTTP 200 wapi.kuwo.cn/openapi/v1/user/freeMode/h5/switches · code=200
领取结果：已领取 30 分钟，今日第 4 次；畅听截止 11-30 15:05（剩余 1 小时 50 分钟）
```

## 后续可选

**A. 把 `info` 接进源** —— 已在 0.3.0 完成：配置页展示状态，并明确对音质无效。

**B. 还原 `kw_sign`**：需要逆向 `libkpk.so`，工作量大且不保证成功；成功后还需构造 DES 加密的 `q` 参数与 `kpk()` 二次处理。

**C. 点数通道**：`musicpay30.kuwo.cn/audi.tion` 的 `getpoint`/`consumpoint` 不需要签名，
实测匿名与真实账号 `count` 均为 0，暂无可用的获取点数入口。
