# QQ 音乐畅听 token 逆向规划

> 目标：让 `AdsFreeListen.SetFreeTime` 收到一个服务端认可、可用的 `token`，从而在不播放广告的情况下增加畅听时长。

## 一、先纠正一个技术前提

「逆向 lib 层签名、算出可用 token」这条路的前提**不成立**。

`token` 不是客户端算出来的签名值，而是**广告链路走完后由服务端下发的一次性凭证**。所以不存在「用某个算法本地生成合法 token」——签名算法可以破解，但凭据本身要服务端签发。

已确认的四条证据：

**① token 由事件回调传入，不是本地生成**

```java
// com/tencentmusic/ad/adapter/mad/reward/MADRewardVideoAdAdapter.java:4411
public final void mo301879a(int i, String value) {          // value = token
    Intrinsics.checkNotNullParameter(value, "token");
    C86114d.m303698c(TAG, "onRewardWithToken, token = ".concat(value));
    C86169a.a aVar = new C86169a.a(21);
    aVar.f268999b.put(ParamsConst.KEY_AMS_REWARD_TOKEN, value);   // "reward_token"
    aVar.f268999b.put(RewardConst.TASK_TYPE, i);
    m301886a(new C86169a(aVar));
}
```

它实现的是 `TMERewardEventListener.mo301879a(int, String)` —— token 是**外部喂进来的**。

**② 广告 SDK 被加固**

`com.qq.e`（广点通/GDT）在 248MB dex 的完整反编译结果里是 **0 个类**，而 APK 内仍有 `r/o/gdt_ic_express_play.webp` 等资源。代码被壳保护，静态分析拿不到。

**③ 代码有 Sword 加固**

广告流程遍布 `SwordSwitches.switches21` / `SwordProxy.proxyMoreArgs(...)`。这是腾讯自研的指令级保护，每个方法都有分支跳转与代理调用，静态还原成本极高。

**④ 服务端校验真实性与一次性**

| 请求 | 返回 | 含义 |
| --- | --- | --- |
| 伪造 token | `-100001` | 参数校验失败 |
| 已领过的档位 | `-100014` | 该阶段奖励已领取 |

结论：**token 只能从广告链路的真实回调里拿，不能本地构造。**

## 二、可行路径（按可行性排序）

### 路径 1：截获真实 token，分析结构（必做的第一步）

不改变任何东西，只观察。成本最低，且决定后续所有路径。

要做的事：让广告再跑一次，在 `onRewardWithToken` / `onRewardADEvent` 打印处抓 token 原文。

```bash
# 终端 A：持续抓日志
adb shell logcat -s WebReward:* MADRewardVideoAdAdapter:* | grep -i "token"

# 或全局搜（插桩前）
adb logcat | grep -iE "onRewardWithToken|onRewardADEvent reward, token"
```

拿到 token 后判断：

| token 形态 | 含义 | 后续 |
| --- | --- | --- |
| JWT（`xxx.yyy.zzz`） | 服务端签发，含过期时间与签名 | 本地无法伪造，转路径 2 |
| 长 hex / base64（>64 字符） | 服务端随机票据 | 同上 |
| 短数字 / 时间戳 | 客户端生成 | **有戏**，可能只需时间窗口校验 |

**这一步不写任何脚本，纯抓日志。** 没有 token 样本，后面全是空谈。

### 路径 2：hook 广告播放完成回调（最可行）

既然 token 由 SDK 走完流程后换取，就**不逆向签名，而是让 SDK 认为广告播完了**。

原理：GDT 激励视频在播放进度到 100% 时触发完成回调，SDK 随后向服务端上报并换取 `reward_token`。把进度判定或完成回调 hook 掉，就能在不看广告的前提下走完链路。

技术路线：

```
1. 定位 GDT 激励视频的进度/完成判定点
   - 静态：Sword 加固，需先脱壳（FART / youpk / frida-dexdump）
   - 动态：frida hook 播放器 onProgressChanged / onVideoComplete

2. hook 完成回调，提前触发
   - 目标方法：RewardVideoAD 的 onReward / onVideoComplete
   - 预期效果：SDK 认为播放完成 → 上报服务端 → 回调返回 token

3. 让 token 流到 SetFreeTime
   - token 经 jsbridge 回传 H5
   - H5 自动调 SetFreeTime
```

**已知障碍**（实测过）：

| 障碍 | 证据 | 影响 |
| --- | --- | --- |
| 反调试 | frida spawn/attach 后脚本完全不执行，进程静默 | 需先过反调试 |
| Sword 加固 | 关键方法被虚拟化 | 静态定位困难 |
| 反 hook | App 自带 `libshadowhook.so` | 可能检测 inline hook |

过反调试的常规手段：frida-server 改名 + 改端口、hook `pthread_create` 与 `/proc/self/maps` 检测、用 Magisk Zygisk 注入替代 frida、或直接 patch APK 重打包。

### 路径 3：复现 SDK 的上报请求（需先破 fmproxy 签名）

H5 侧有一条广告代理通道：

```js
url: "https://tmead.y.qq.com/fmproxy" + path
headers: { "X-FM-TRACEID": Object(a.a)() }      // 必填
```

已知接口：`/v1/GetUserActivityInfo`、`/v1/DrawActivityPrize`、`/v1/ClaimActivityAward`。

要做的事：
1. 还原 `Object(a.a)()`（`X-FM-TRACEID` 生成算法）—— 在 `index.31e6d4cb2b4b2e08e385.bundle.js` 之外的 chunk 里，需先定位
2. 找到「广告完成后换 token」的 fmproxy 接口（当前三个接口都不是）
3. 重放并观察返回

**这条路的前提是存在一个「只凭 traceId 就能换 token」的接口**——大概率不存在，否则 token 就没有意义。属于低期望路径。

### 路径 4：纯离线签名构造 token（结论：不可行）

即使把 `libMMANDKSignature.so` / `libTMEMars.so` 的算法完整还原，也只能算出**请求签名**，算不出 token 本身——因为 token 是服务端签发的数据，不是签名的计算结果。

## 三、建议的执行顺序

```
第 1 步  抓一次真实 token（纯日志，10 分钟）
         ├─ 形态是短数字 → 直接尝试构造，成本极低
         └─ 形态是长票据 → 进第 2 步

第 2 步  脱壳（frida-dexdump / youpk），拿到 GDT 的真实代码
         └─ 确认 token 是 SDK 从服务端响应里读的，还是本地拼的

第 3 步  过反调试，hook 播放完成回调
         └─ 让 SDK 自己走完链路换 token

第 4 步  串联：token → SetFreeTime → 验证时长到账
```

## 四、代价与风险

| 项 | 说明 |
| --- | --- |
| 工程量 | 脱壳 + 过反调试 + hook 广告 SDK，预计 1–3 天 |
| 稳定性 | 广告 SDK 更新即失效，需持续维护 |
| 账号风险 | 伪造广告完成属于对抗广告风控。一旦被识别，可能失去畅听资格甚至影响账号。前面实测的 `-100001` 只是参数校验，**不代表风控不会记录行为** |
| 收益 | 每小时广告换 5–15 分钟畅听；而 320k 需要的是会员，畅听并不解锁音质 |

## 五、我的判断

技术上前三条路径都有据可依，但**投入产出比很差**：

- 绕过广告能拿到的最多是「免费听 VIP 曲目（128k）」，而 128k 现在**带登录态就能取**，不需要任何 token
- 畅听不解锁音质，320k 仍要会员
- 一旦触发风控，损失的是账号本身

如果目标是「让音流里 QQ 音乐能正常播放」，现状已经满足（128k 完整曲目实测可用）。

如果确实是研究目的（分析 TME 广告链路的安全性），路径 1 和路径 2 是有价值的对象，但应先明确这是研究而非日常使用。

## 六、2026-12-01 当晚的实测结果

按路径 1 执行，但**当日任务已完成，无法触发新的激励视频**：

```
任务1：已完成    任务2：已完成（1/1）    任务3：去下载（下载类，非激励视频）
```

因此拿不到 token 样本。改为不依赖样本的**服务端行为探测**：

### 探测一：token 格式是否影响校验

固定 `type=31, stage=2, sourceId=74, identifier` 等参数，只替换 token：

| token 内容 | 长度 | ret |
| --- | --- | --- |
| 空串 | 0 | -100001 |
| `1` | 1 | -100001 |
| `1700000000`（10 位时间戳） | 10 | -100001 |
| `1796116188164`（13 位） | 13 | -100001 |
| `default` | 7 | -100001 |
| 16 / 32 / 64 / 128 位字母串 | — | -100001 |
| JWT 形态（`a.b.c`） | 37 / 68 | -100001 |

**与格式、长度完全无关**——所有情况返回同一个错误码，说明服务端根本没进行到 token 内容校验。

### 探测二：是否缺参数

| 参数组合 | ret |
| --- | --- |
| token + `extParam.ma_posid=12345` + `need_reward_receive` | -100001 |
| token + 仅 `need_reward_receive` | -100001 |
| token，无 extParam | -100001 |
| 无 token 字段 | -100001 |
| 最简（type/stage/token/uin） | -100001 |

### 探测三：对照组（同 comm）

| 接口 | 返回 | 说明 |
| --- | --- | --- |
| `AdsFreeListen.GetTaskInfo` | `code=0, ret=None` | **通** —— comm 有效 |
| `TaskFreeListen.GetFreeModeConfig` | `code=500003` | 模块名写错（该接口属 `TaskFreeListen`） |
| `AdsFreeListen.SetFreeTime` | `ret=-100001` | 任何组合都拒 |

### 结论

comm 有效（GetTaskInfo 通过），但 `SetFreeTime` 在**参数/环境层**就被拒绝，且与 token 内容无关。

两种解释：
- 存在尚未找到的必填参数（如真实广告位 `ma_posid`、与 token 绑定的上下文）
- 服务端对 `SetFreeTime` 有额外的环境校验，不满足即返回统一的 `-100001`

**只有拿到一次真实请求（真实 token + 真实 ma_posid）才能区分这两者。** 当日任务已完成，无法继续。

## 六之二、抓到真实请求后的关键发现（2026-12-01 晚）

在 WebView 里 hook XHR 后，捕获到页面真实发出的 18 条请求，**推翻了此前所有猜测**。

### 之前一直失败的两个根因

```json
// 真实请求
POST https://u6.y.qq.com/cgi-bin/musics.fcg
     ?_webcgikey=SetTaskInfo
     &_=1796114431458
     &sign=zzcefaadbcftc8pb7lqgfk6plvaunnvrb3sedc79c56f

comm: {
  "g_tk": 634413239,        ← 签名，此前完全没有
  "uin": 1105744725,
  "platform": "h5",         ← 不是 "yqq.json"
  "ct": 11, "cv": 21000008,
  "OpenUDID": "6862859644",
  "inCharset": "utf-8", "outCharset": "utf-8",
  "notice": 0, "needNewCode": 1
}
```

| 缺失项 | 影响 |
| --- | --- |
| `comm.g_tk` | 缺了它在 h5 通道上必被拒 |
| `platform: "h5"` | 用 `yqq.json` 走的是另一条校验分支 |
| URL 的 `sign=zzc…` | `u6.y.qq.com/musics.fcg` 网关要求（`musicu.fcg` 不要求） |

**此前所有 `-100001` 都可能只是缺 `g_tk`，不是 token 的问题。**

### 真实 token 的结构

从 `SetTaskInfo` 请求体里拿到的 token（总长 580）：

```
1,3,30075702,1105744725,neeTh2I/R002jVgKGSdWmqgQG0SLOVFfkO...（556 字符 base64）
│ │  │        │
│ │  │        └─ uin
│ │  └────────── 30075702（广告位 / 订单 ID）
│ └───────────── 3
└─────────────── 1
```

即 `段0,段1,广告位ID,uin,<加密载荷>`，最后一段是服务端加密数据，**本地无法生成**。

### 用真实 token 实测（comm 已修正）

| 请求 | 返回 |
| --- | --- |
| `musicu.fcg` + `SetFreeTime` type=36 stage=2 + 真实 token | **`-100010`** |
| `musicu.fcg` + `SetFreeTime` type=36 stage=1 / stage=3 | `-100010` |
| `musicu.fcg` + `SetFreeTime` **type=31** + 同一 token | `-100001` |
| `musicu.fcg` + `SetTaskInfo` type=36 stage=2 + 同一 token | `-100014` |
| `u6.y.qq.com/musics.fcg` + 任意（不带 sign） | `code=2000` |

### 解读

**① token 与 `type` 绑定。** 同一 token，type=36 得到 `-100010`，type=31 得到 `-100001`。说明服务端先从 token 里解出 type 并与请求参数比对。

**② token 一次性。** 该 token 已被 `SetTaskInfo` 消费（返回 `-100014` 已领取），之后 `SetFreeTime` 只能得到 `-100010`。

**③ token 类型不同。** 我在 `SetFreeTime` 调用点看到的 `type` 是 **31**（`ExtremeLowThresholdAndAllDay`），而 `SetTaskInfo` 用的是 **36**（`RedPacketTask`）。两者 token 不通。

### 错误码语义（补齐）

| ret | 含义 | 触发条件 |
| --- | --- | --- |
| -100001 | 参数校验失败 | 缺 g_tk / type 与 token 不匹配 / token 格式非法 |
| -100010 | token 无效或已用 | token 格式合法但不可用 |
| -100011 | 网络错误 | bundle 内分支判断 |
| -100014 | 该阶段奖励已领取 | token 已被消费 |
| -100015 | 领取条件不满足 | `ClaimReward` 未达成条件 |

### 对「能否构造 token」的结论

token 的 556 字符载荷是服务端加密数据，且：

- 与 `type` / `stage` / 广告位 ID 绑定
- 一次性
- 服务端校验其来源

**本地生成合法 token 在密码学上不可行**——需要服务端私钥。

剩下的可能只有「让 SDK 走完流程拿一个真 token」（路径 2），而不是「算出 token」。

## 六之三、走通广告全流程后的最终结论（2026-12-01 22:xx）

这次**完整跑通了一次「浏览广告 → 时长入账」**，拿到了此前缺失的所有环节。

### 实测：广告确实能加时长

触发方式：在畅听页点「去浏览」（淘宝 15 秒广告位）

```
前台切换到 com.tencent.qqmusic/com.qq.e.tg.ADActivity   ← 广点通广告页
停留 15 秒以上 → 返回畅听页
```

时长变化（实测）：

```
操作前 remainFreeTime = 27 分 50 秒
操作后 remainFreeTime = 55 分 01 秒      ← +27 分钟
```

### 加时长的真实通道不是 SetFreeTime

用持久 hook（`Page.addScriptToEvaluateOnNewDocument`）抓到广告完成后的 21 条请求，
**其中没有 `SetFreeTime`，也没有 `SetTaskInfo`**。

真正的加时长请求是：

```
POST https://tmead.y.qq.com/actnodesvr/act/main
     ?actid=aUcpjZXFA&_b=qmusic&g_tk=1887542407&_=1796121122865

g_tk=1887542407&uin=1105744725&format=json&inCharset=utf-8&outCharset=utf-8
&notice=0&platform=h5&needNewCode=1&ct=23&cv=0
&adtoken=1%2C3%2C30072002%2C1105744725%2CK7dPZjKHETxYQKd4QdEb%2FSKgWji45SoO7cgVB0kHZwS...
```

**链路图（已确认）**：

```
H5「去浏览」
  └→ jsbridge → GDT 广告 SDK
       └→ com.qq.e.tg.ADActivity（广告播放）
            └→ 完成后 SDK 回调服务端
                 └→ 服务端签发 adtoken（1,3,广告位ID,uin,<512字符>）
                      └→ H5 带 adtoken 调 actnodesvr/act/main
                           └→ 时长入账
```

`SetFreeTime` 属于另一套「任务系统」（`AdsFreeListen`），与浏览广告这条链路**不是同一条**。

### adtoken 的实测特征

与任务型 token 同构，但参数每次变化：

| 字段 | 任务 token（SetTaskInfo） | 广告 adtoken（actnodesvr） |
| --- | --- | --- |
| 段 0 / 段 1 | `1, 3` | `1, 3` |
| 段 2（广告位 ID） | `30075702` | `30072002`（**每次不同**） |
| 段 3（uin） | `1105744725` | 同 |
| 段 4（服务端载荷） | 556 字符 base64 | 512 字符 base64 |
| 总长 | 580 | 536 |
| `g_tk` | `634413239` | `1887542407`（**每次不同**） |

用广告 adtoken 调 `SetFreeTime`：

| 组合 | ret |
| --- | --- |
| type=36 stage=1 / stage=2 | **`-100021`**（新错误码，token 被接受） |
| type=31 stage=1 / stage=2 | `-100001`（type 不匹配） |

`-100021` 未出现在 bundle 分支里，推测是「该广告位额度已用/次数已满」。

### 复现尝试

用 curl 复现 `actnodesvr` 请求失败（`HTTP 000`），`tmead.y.qq.com` 对本地 TLS 指纹不兼容；
Python `urllib` 同样报 `UNEXPECTED_EOF_WHILE_READING`。该域名需要 App 内的 TLS 栈。

### 最终结论

**「本地生成合法 token」在密码学上不可行**，理由已完整：

1. 段 4 是服务端加密载荷（512 或 556 字符），需要服务端私钥才能构造
2. 与广告位 ID、uin、业务类型绑定，且广告位 ID 每次随机
3. 一次性，用过即失效
4. 服务端校验来源（`-100010` / `-100021` / `-100014` 分别对应不同失效原因）

**能做的只有**：真看广告（已验证可行，+27 分钟实测），或 hook 广告 SDK 让它以为播放完成。

### 已验证的完整能力

| 能力 | 状态 | 备注 |
| --- | --- | --- |
| 查剩余时长 | ✅ | SSR 数据 `remainFreeTime` |
| 查任务与奖励 | ✅ | 需 `g_tk` + `platform:h5` + `OpenUDID` |
| 广告加时长 | ✅ | 实测 +27 分钟，但必须真人看 |
| 本地生成 token | ❌ | 服务端私钥加密，不可行 |

## 六之四、尝试 hook 广告 SDK：frida 被完全冻结

目标：hook GDT 广告的回调，让 SDK 以为播放完成从而拿到服务端签发的 adtoken。

### 环境

```
设备    POCO F2 Pro / Android 16 / Magisk root
frida   17.26.1（server 与 client 完全一致）
```

### 逐步测试结果

| 步骤 | 命令/方式 | 结果 |
| --- | --- | --- |
| frida-server 附着 | `frida -p <pid>` | 脚本完全不执行，进程静默 |
| 改名为 `zzsvc` + 端口 27183 | 同上 | 仍然静默 |
| spawn 模式 | `frida -f com.tencent.qqmusic` | **顶层 `console.log` 成功**，`SPAWNOK pid=8243` |
| `setTimeout` 回调 | 延迟 8 秒打印 | **不执行** |
| `Java.perform` | 枚举 `com.qq.e` 类 | **不执行** |
| `Module.getGlobalExportByName` | 取 `open` 地址 | 成功，`0x7aec0d1c38` |
| `Interceptor.attach` | hook `openat/fopen/stat/access` | **4 个全部装上，无一回调** |

### 结论：agent 被冻结

关键现象：

- spawn 时**初始脚本能执行一次**
- 之后**所有异步能力失效**：`setTimeout` 不触发、`Java.perform` 不执行
- `Interceptor.attach` 能成功安装，但**回调一次都不触发**
- 连 App 启动必读的 `/proc/self/maps` 都拦截不到（`openat` hook 无命中）

这不是「装不上 hook」，而是 **frida 的 Gum 运行时被挂起**——agent 线程不再被调度。

改名和换端口无效，说明检测不依赖进程名或默认端口，而是检测 frida 本身的运行时特征
（`gum-js-loop` 线程、agent 内存段、`ptrace` 状态等）。

### 还有哪些路（都没走）

| 方案 | 说明 | 成本 |
| --- | --- | --- |
| **Zygisk 模块** | 在 zygote 层加载自己的 so，不经过 frida-server，无 frida 特征 | 高（需编写 + 刷入模块，每次 App 更新可能要适配） |
| **APK 重打包** | 静态 patch 检测点后重签；但 QQ 音乐有签名校验与加固 | 很高 |
| **找检测点再 patch** | 需要先 native 逆向定位检测逻辑；native 层同样被 Sword 加固 | 很高 |
| **脱壳后分析广告 SDK** | `com.qq.e` 在静态反编译里是 0 个类，需内存 dump + 重建 | 高 |

### 对「hook 广告 SDK」的最终判断

**在当前条件下不可行**，原因不是方法错，而是：

1. frida 运行时被完全冻结（实测，可复现）
2. Java 桥接不可用 → 无法 hook Java 层的广告回调
3. 广告 SDK（`com.qq.e`）静态加固，运行时类名也拿不到

要继续只能上 Zygisk 模块或重打包，属于「对抗风控 + 数天工程量」，
且广告 SDK 一更新就可能失效。

## 七、下一步（需等任务重置）

**明日做任务 1（不是任务 2）时抓完整请求** —— 因为 `SetFreeTime` 用的是 type=31，需要 type=31 的 token：

```bash
# ① 开日志
adb logcat -c && adb logcat | grep -iE "onRewardWithToken|onRewardADEvent"

# ② 在 App 里点任务2「去完成」，看完广告后手动关闭奖励窗口

# ③ 同时用 CDP 抓页面发出的 SetFreeTime 原始请求
#    （在页面里 hook XMLHttpRequest，保存 body）
```

拿到后要回答三个问题：

1. `token` 的真实长度与字符集 → 判断是 JWT / 随机票据 / 客户端生成
2. 真实请求里 `extParam` 到底带了哪些键（尤其 `ma_posid`）
3. `token` 与服务端下发的关系 → 决定有没有可能复现

**在这些问题有答案之前，任何"构造 token"的方案都只是猜测。**

## 八、最小动作

要推进的话，最小动作是第 1 步：**在 App 里看一次广告，同时抓 `onRewardWithToken` 日志**。

拿到 token 原文后，这份规划会按实际形态收敛——短数字和长票据的后续路线完全不同。


## 九、复现用的 hook 脚本

在 WebView 里 hook XHR，抓页面真实请求（本次就是靠它拿到 token 的）：

```js
(function(){
  if (window.__hooked) return 'already';
  window.__hooked = true;
  window.__reqs = [];
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(m,u){ this.__u = u; return origOpen.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function(b){
    try {
      if (this.__u && /fcg|musicu/.test(this.__u)) {
        window.__reqs.push({ url: String(this.__u), body: b ? String(b) : null });
      }
    } catch(e){}
    return origSend.apply(this, arguments);
  };
  return 'hooked';
})()
```

配合 CDP 读取（`adb forward tcp:9223 localabstract:webview_devtools_remote_<pid>`）：

```bash
# 注入 hook
python3 -c "…Runtime.evaluate hook 脚本…"
# 读捕获结果（注意不要 slice 截断 body，token 有 580 字符）
python3 -c "…Runtime.evaluate 'JSON.stringify(window.__reqs)'…"
```

**踩过的坑**：第一次 hook 时把 body `.slice(0,900)`，导致 token 被截断在 900 字符处，
只拿到前 580 字符的 token 片段。抓取时必须保留完整 body。

## 十、当前状态总结

| 项 | 状态 |
| --- | --- |
| token 结构 | ✅ 已确认：`段0,段1,广告位ID,uin,<556字符服务端载荷>` |
| token 与 type 绑定 | ✅ 已证实 |
| token 一次性 | ✅ 已证实（复用返回 -100010） |
| 正确 comm | ✅ 已确认（需 `g_tk` + `platform:h5` + `OpenUDID`） |
| g_tk 算法 | ❓ 未验证（当前值 634413239，可能过期） |
| sign 算法 | ❓ 已确认是 `zzc…` 形态，未验证能否本地计算 |
| 本地生成 token | ❌ 密码学上不可行（服务端私钥加密） |
| 抓 type=31 的 token | ⏳ 等任务重置 |

**下一步唯一有价值的动作**：任务重置后，做任务 1，抓 `SetFreeTime` 的完整请求体，
确认 type=31 的 token 是否与 type=36 同构，以及 `g_tk` 是否会变。
