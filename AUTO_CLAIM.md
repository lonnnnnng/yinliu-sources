# 酷狗概念直连 0.3.0：补领能力与历史记录

更新日期：2026-11-29。作者：long。

当前0.3.0包含广告额度分支与日历补领回退，仅声明128k。文件为[sources/kugou-concept.js](sources/kugou-concept.js)，46,887字节，SHA256 `5022f8d56d743993327dfff94b1ee228c18a8097614ee8a8f8c5b45780dd7fe1`。本轮只核对代码、制品和既有记录，没有再次领取。

最新状态：验证器《晴天》269秒连续播放通过；2026-11-29 00:15的开发记录报告Node同构执行新增24小时并服务端回查，该记录不等于手机QuickJS自然触发领奖。真机长期跨日循环与两类额度叠加仍未验证。详见[当前README](README.md)和[分阶段验收](ACCEPTANCE.md)。

下方保留0.2.2日历分支的历史设计、当时hash与设备状态；其中“没有广告上报”“当前0.2.2”等描述只适用于历史版本。

## 0.2.2日历补领历史基线

记录日期：2026-11-27，北京时间。作者：long。独立源文件为 [sources/kugou-concept.js](sources/kugou-concept.js)，无需额外部署服务。未修改、提交或推送音流 Android 仓库。

## 实际使用行为

隔一段时间没听歌，再通过这个源获取歌曲地址时，脚本会在本人登录态有效的前提下查询 VIP 日历。它以今天及随后 6 天为目标，有空缺且可领额度大于 0 时，本轮最多补 3 天。不是一次补满 31 天，也不领取已经确认领过的日期。

| 条件 | 行为 |
| --- | --- |
| 未登录或配置为“关闭” | 只运行播放取址，不查询/领取奖励 |
| 有 token/userid，今天起 7 天全部已领取 | 查询后跳过，不发领取 POST |
| 7 天有空缺且服务端给出可用额度 | 优先采用范围内的服务端建议日期，否则选最早空缺；最多尝试 3 个日期 |
| 提交返回成功 | 再查日历，只有该日 receive_vip=1 才计为本轮确认到账 |
| 额度为 0 或返回 304000 | 立即停止，不换远期日期继续请求 |
| 131001、日历不明、验证码、请求失败或超时 | 停止本轮；不将未知结果记作到账，不直接令已取得的播放 URL 失败 |

配置位于音流的本源“音源配置”，字段名为“使用时自动补领 VIP（开启/关闭）”，默认“开启”。文本框兼容当前音流配置能力。登录凭据不包含在脚本内；用户要求正式音流播放验收后，已通过手机内剪贴板将本人验证器扫码登录态保存到源配置，未导出到电脑或聊天，使用后覆盖临时剪贴板。

## 触发、时间预算与去重

- 只在 `musicUrl` 被调用时触发。打开 App、导入、配置恢复均不请求奖励接口；URL 缓存命中可能完全不运行脚本。
- 正常取址与回退优先。拿到并校验可播地址后，在返回前执行有限补领，以适配宿主结束请求后清理网络和计时器的行为。
- 播放请求总预算 14 秒；补领预算最多 3 秒，预留 500 毫秒返回余量。每个补领网络请求最多 1 秒，另有 JS 截止计时取消。真实耗时和宿主调度可能影响可完成的天数，不能保证每轮补满 3 天。
- 如果正常取址全部失败且仍有预算，尝试补领；只有本轮确认新增权益后才重试一次概念版取址。没有预算则保留原播放失败，不无限等待。
- 同一账号、同一个 JS 全局会话、同一北京时间日期最多一轮，包括失败/超时。不会每首歌都提交。
- QuickJS 实例重建会丢失内存限频标记；重新查询服务端日历去重。没有跨重启的持久定时调度，也不会在 App 关闭时自动运行。
- 日期按 UTC+8 计算，不依赖 QuickJS 未必具备的 Intl；切换账号不复用另一个账号的补领状态。

## 已验证与未验证

当前生产 JS SHA-256：`e47bcbbfc6b0cba7e5fb33dbef36b58067379da1e2dbdbb77438a1c22d41aa1d`。仅向音流声明 128k，避免宿主默认 320k 请求无法取址；在登录取址失败且缺少 MixSongID 时按原 hash 精确补查公开参数。自动补领策略沿用 0.2.0。

| 层次 | 结果与证据 |
| --- | --- |
| 0.2.2 Node VM + 音流真实 preload + 模拟响应 | `npm test` 43/43 通过；涵盖公开资源精确补查与此前补领/预算分支 |
| 0.2.0 POCO 音流 1.0.1 实际 QuickJS | 10/10 模拟场景通过；不发真实网络。见 `../music-source-verifier/evidence/kg-autoclaim-quickjs-final.json` 与对应 PNG/XML；其 SHA 属于历史 0.2.0 |
| 0.2.0 POCO 本人扫码账号 + 源热载 | 《晴天 / 周杰伦》，128k，连续播放 269 秒并自然结束、未跳转；先取址后查日历，状态 covered，0 次领取。见 `../music-source-verifier/evidence/kg-autoclaim-live-final-status.json` |
| 0.2.2 正式音流本人账号 | 原版《晴天》128k、269 秒，未跳转连续播放至 2026-11-28 00:02:01 自然结束；唯一启用源是 0.2.2。见 `../music-source-verifier/evidence/kg-yinliu-022-qingtian.json` |
| 最终验证器构建 | `:app:assembleDebug :app:lintDebug` 通过；不覆盖安装手机主 APK，以保留内存扫码状态 |
| 指定日期真实到账（此前） | 12/21～12/28 共 8 天到账，concept/tvip 延至 2026-12-29 08:18:08；12/29 返回 304000。见 `../music-source-verifier/DAILY_VIP_RESEARCH.md` |

**未验证：新自动流程在真实账号缺额时连续领取并到账、登录跨天有效性、平台后续额度恢复、长期续期以及 320k/FLAC 可播性。**当前账号已经覆盖目标 7 天且可领额度为 0，因此本轮不具备自动新增到账的线上对照条件；模拟通过和此前日期领取成功不能合并表述成这个分支已经真机通过。

用户清空旧源后，本轮已导入并启用 0.2.2 为默认，文件为 POCO `/sdcard/Download/kugou-concept-0.2.2.js`。调试中导入的旧版和参数诊断源均已停用。正式音流使用实际 QuickJS、网络桥和播放器完成本人账号的取址与实播，区别于此前独立验证器热载。

## 必要脚本与可选工具

| 文件 | 用途 | 日常使用是否需要 |
| --- | --- | --- |
| `yinliu-sources/sources/kugou-concept.js` | 单文件生产源，导入音流 | **需要，只有这一份** |
| `music-source-verifier/app/src/main/assets/scripts/kugou-concept.js` | 同内容打包副本，供独立验证器运行 | 只在使用验证器时需要 |
| `yinliu-sources/test/host.mjs`、`test/kugou-autoclaim.test.mjs`、既有测试 | 开发机模拟回归 | 不需要 |
| `yinliu-sources/tools/build-autoclaim-quickjs-probe.mjs` | 从生产源生成实际 QuickJS 的离线验收脚本 | 不需要 |
| `yinliu-sources/test/fixtures/kugou-autoclaim-quickjs-probe.js` | 仅模拟账号/网络的验收源，不能用于日常播放 | 不需要，验收后停用 |
| `yinliu-sources/test/fixtures/kugou-request-diagnostic.js` | 临时对照公开歌曲参数和业务码，默认关闭补领 | 不需要，验收后停用 |
| `music-source-verifier/tools/live-kugou-session.mjs` 与公开曲目 fixtures | 保留手机扫码会话、热载与脱敏诊断 | 不需要 |
| `music-source-verifier/tools/qingtian-cookie-compare.mjs` | 同资源、同设备、128k 下登录/匿名对照；凭据在手机内，结束调用 restore | 不需要 |
| `music-source-verifier/tools/kugou-daily-probe.js`、`kugou-daily-fixture-tests.mjs` | 历史显式日期领取探针及保护测试，受日期白名单限制 | 不需要，不是自动补领运行依赖 |

后续修改生产源时应同步验证器副本，重新生成离线验收脚本。不要把离线 probe 当作生产源导入日常使用；无需安装 Node 服务或 KuGouMusicApi 服务。
