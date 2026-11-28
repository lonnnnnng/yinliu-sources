# 配置页标题显示实时状态：现状与两个备选方案

日期：2026-11-28。作者：long。

## 目标

配置页标题一眼看出「能不能用、还剩多少」，三态可区分：**未登录 / 登录失效 / 正常（带剩余额度）**。

## 现状（已实现并真机确认）

| 源 | 标题行为 |
| --- | --- |
| 网易云 | 打开配置页时探测 `/xeapi/nuser/account/get`：有 `profile.userId` → 有效；无 → 失效；`MUSIC_U` 缺失 → 未登录 |
| 酷狗 | 纯本地状态（`adState.hours` + `loginState`），不发请求；取址成功标记有效，取址被拒/`20028` 标记失效 |

实测（Node 同构 + 真实账号）：

```
打开配置页标题   → 网易云 XEAPI 直连（未登录）
保存后再打开     → 网易云 XEAPI 直连（免费听剩余 15 小时 41 分钟）
失效 token       → 网易云 XEAPI 直连（登录已失效，请重新配置）
```

真机（POCO `31936bb6`）确认：**配置对话框里始终显示「未登录」**，即使输入框里已经回填了已保存的 Cookie。

## 为什么对话框里显示「未登录」

音流 `UserApiHostDialogs.kt:60`：

```kotlin
val runtime = remember(scriptId) { QuickJsUserApiRuntime(configStore = preferences, restoreConfiguration = false) }
```

配置对话框用 `restoreConfiguration = false` 的独立实例（设计上避免"未保存就影响播放源"），所以：

1. `runtime.load(script)` — 脚本全新加载，`settings.cookie` 为空
2. `runtime.openConfig()` → `showConfigView` — 脚本此时没有 Cookie
3. 宿主把已保存的 Cookie 回填进**输入框**（`values`），但脚本闭包里仍是空

标题写「未登录」**语义准确**：它描述的就是这个编辑实例的当前状态。

## 备选方案 A：改宿主协议（成本大）

让 `showConfigView` 带上宿主手里的已存值：

```kotlin
// UserApiPreload.kt 里增加
const openConfig = (values) => new Promise(...) => configHandler(values)
```

脚本侧：

```js
host.on(host.EVENT_NAMES.showConfigView, async values => {
  if (values && values.cookie) client.configure(values.cookie);
  await client.refreshStatus();
  return { title: titleOf(), config: [...] };
});
```

**代价**：改动宿主协议，需要兼容所有存量脚本（旧脚本不接参数仍应工作），并同时改 `app/` 与所有判定性测试。收益是配置页能显示真实剩余时长。

## 备选方案 B：状态写进字段描述（不改宿主）

`showConfigView` 已是无参回调，但**字段描述**会在宿主回填后重新渲染。思路是让 `cookie` 字段的 `description` 只承担"说明"，把实时状态移到**保存结果 Toast**：

```js
async onSave(values) {
  client.configure(values.cookie, ...);
  const probe = await client.refreshStatus(values.cookie);  // 传当前表单值
  return { result: true, message: '已保存；' + describeLogin(probe.login, probe.rights) };
}
```

**问题**：`onSave` 变 async 后与 `host.saveConfig` 的同步契约冲突（测试里 `saveConfig` 直接取返回值），且破坏"导入与恢复不联网"的既有承诺。本轮已因此回退。

若要采用 B，需要先确认音流是否支持异步 `onSave`（当前 `UserApiPreload.kt` 的 `saveConfig` 是同步 `return`）。

## 现状的可用性

- **播放实例**（`restoreConfiguration = true`）能正确恢复 Cookie，标题/状态准确
- 用户想确认剩余额度，可靠办法：播一首 VIP 曲，看是否返回试听（返回试听且报"剩余 N 分钟"即为真实读数）
- 或直接看 `~/.config/netease-vip-auto` 的日志（本机工具链）

## 待决策

A / B / 维持现状，三者取舍取决于是否愿意改宿主协议。
