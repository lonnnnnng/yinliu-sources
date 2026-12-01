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

## 七、下一步（需等任务重置）

**明日在 App 内做一次任务 2，同时抓完整请求。** 这是唯一能推进的动作：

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
