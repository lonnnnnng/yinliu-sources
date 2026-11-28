# 配置页状态限制与LX源兼容性评估

核对日期：2026-11-29。作者：long。状态：文档与离线原型验证完成，音流Android代码未改。

## 实际问题

输入框已回填Cookie，标题却显示“未登录”。这反映配置编辑实例没有恢复该值，不能当作真实账号登录失效；也不能把“播放实例已恢复配置”描述成编辑页实时同步其状态。

网易标题需要登录与权益查询结果；酷狗标题只读本地状态，“今日广告额度”是已领取数而非剩余时长。即便解决Cookie传递，也不会自动解决跨实例状态同步。

## 当前源码链路

源码根目录：`/Users/long/Documents/CodexProjects/yinliu`。

| 位置 | 已核对行为 |
| --- | --- |
| `app/src/main/java/com/lonnnnnng/musicplayer/ui/UserApiHostDialogs.kt:60` | 编辑页创建`restoreConfiguration=false`的独立runtime |
| 同文件`:77` | 先load再openConfig，之后Compose回填字段；标题取view.title |
| `app/src/main/java/com/lonnnnnng/musicplayer/userapi/QuickJsUserApiRuntime.kt:110` | JS生成视图后才读持久配置，仅覆盖字段value，不重算title |
| 同文件`:78` | 播放实例初始化后可执行configRestore恢复闭包 |
| `app/src/main/java/com/lonnnnnng/musicplayer/userapi/UserApiPreload.kt:108` | 现有开页调用configHandler()，严格无参数 |
| 同文件`:116` | 保存调用onSave并等待Promise；当前已经支持异步保存 |
| 同文件`:212` | configRestore依次openConfig、合并值、执行onSave，拒绝则加载失败 |

此前文档中“onSave只支持同步”“宿主回填后会重新计算字段描述”的说法已移除：当前代码不支持这些判断。宿主回填的是value，title和description均来自此前生成的视图。

## 为什么不能直接打开restoreConfiguration

将编辑runtime改为true，会让打开表单之前执行保存回调。对普通不提供配置的LX源影响有限，但对配置扩展脚本可能产生以下变化：

- handler和onSave额外运行，网络验证及其他回调副作用提前发生。
- 旧配置无效且onSave拒绝时，load失败，用户无法进入表单修复旧值。
- handler可能缓存标题，额外恢复也不保证动态标题正确。
- 编辑隔离仍存在，但它不能阻止远端请求等外部副作用。

音流设计文档`docs/13-host-parity-20261125.md`明确保留编辑实例不自动恢复，以便修复无法恢复的配置。

## 建议的通用扩展方向

保留旧配置调用约定，只对明确启用新能力的脚本传入只读上下文：

1. Kotlin打开编辑页时，按当前script.id读取已保存值，作为快照交给本次configOpen。
2. preload保留旧handler零参数调用。仅当脚本明确声明音流配置上下文版本时，才调用带上下文的handler。
3. 上下文只含字符串值副本，过滤不允许的键与超长值并冻结；不暴露存储对象和写入口。
4. 开页不执行onSave；保存仍经当前Session/view ID校验和onSave接受后才写入存储。
5. 播放与兜底实例的原有恢复路径、request payload/this、HTTP、timer、crypto和buffer协议保持不变。
6. 配置快照表示“已保存”，不表示“当前账号有效”。需要真实状态的源还需独立只读查询及失败显示，不能靠缓存标题代替。

离线原型使用注册配置handler时的可选第三参数作为明确选择标志；它仅用于评估，并非已发布API。正式接入应提供可检测的能力版本，并让新脚本在旧宿主上仍能使用原表单。不得把音流扩展冒称为上游LX已经支持的标准。

网易与酷狗现有handler均尚未消费这个新上下文，因此宿主原型通过不代表这两个源的标题问题已经修复。

## 对上游洛雪LX源的影响

| 类型 | 候选方案预期影响 | 验证限制 |
| --- | --- | --- |
| 仅注册request/inited的普通源 | 不进入配置新分支，原请求协议保持 | 离线夹具通过，未穷举真实第三方脚本 |
| 现有无参数配置handler | 保持arguments.length===0，不隐式保存 | 返回视图及Promise保存已对照 |
| 通过lx.send返回配置页的源 | 保留原通道 | 新上下文send路径已对照 |
| 明确选择新能力的源 | 生成标题前获得当前源保存值副本 | 需Android接线、源适配及真机回归 |
| 旧值已失效的源 | 保持编辑修复入口，不先执行onSave | 离线拒绝/修复场景通过 |

仓库既有上游比对针对LX Mobile固定提交`0669d1b6d419967822ff52ec06e50b9613bfd136`，该版本没有showConfigView。此次未联网重查上游最新分支，判断以音流当前协议及该历史对照为范围，不承诺所有版本或所有脚本零回归。

## 本轮离线验证

工具：[tools/verify-config-context-compat.mjs](tools/verify-config-context-compat.mjs)。只读真实Kotlin preload，候选替换只发生于Node内存，使用虚构配置与模拟响应，不加载平台源、不发真实网络。

```zsh
node tools/verify-config-context-compat.mjs
```

结果：**9组通过、0失败**。包含原版与候选各自的普通请求/this/HTTP/timer/MD5、旧零参数配置和async onSave，以及首次无配置、已有配置、冻结快照、无效配置可修复、原restore流程、send方式返回视图。

当前preload源码SHA256：`e15bd8f6c16b827e5d7089c0026157037008329f60b559d5023824e6321424e6`。结果见 [配置协议离线记录](evidence/config-context-compat-20261129.json)。

**未覆盖**：Kotlin存储接线、真实QuickJS执行、脚本间持久配置隔离端到端回归、超时/取消/重载竞态、新旧实际LX源集合回归和手机UI。正式实现后应复用UserApiHostRegressionTest与UserApiHostPersistenceTest，补充编辑页动态标题和上下文生命周期场景。

本轮结论是“存在保持旧协议的可选扩展方案，JS层离线对照通过”，不是“音流已修改或所有LX源已回归通过”。
