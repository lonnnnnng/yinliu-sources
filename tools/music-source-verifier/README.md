# 音源验证 2.8.0

应用名 **音源验证**（原「音乐源验证器」）。Android 独立验证工具。本人通过平台网页或酷狗概念版扫码登录后，读取当前工具登录会话，复制对应源配置，并验证已有账号权益下的播放地址。包名 `com.lonng.musicverify`，最低Android 8.0。

## 签名

本版起改用**正式发布证书**（RSA 4096，有效期约 27 年，DN `CN=long, OU=Music Source Verifier, O=lonnnnnng, C=CN`），
证书 SHA-256 指纹 `596965e4d83a99b1bf8f90e69f520bf79b7cc48970fbaa2cac6194bbea089257`。

密钥库与口令放在仓库之外（`~/.android-keys/musicverify-release.jks` 与根目录 `keystore.properties`），
两者均被 `.gitignore` 排除；`keystore.properties.example` 提供字段说明，不含真实值。
缺失签名配置时 release 构建产出**未签名 APK**，不会回退到 debug 证书。

> **与 0.1.x / 0.2.x 不能覆盖安装**：那些版本用的是 Android Debug 开发证书。
> 安装本版前需要先卸载旧包（会清除该工具的 WebView 登录态，需重新登录）。

## 本版变更

- **签名**：从 Android Debug 开发证书切换为正式发布证书。
- **修复文件选择器**：原用 `application/javascript` 过滤，Android 常把 `.js` 归为未知类型，
  导致「下载」目录显示「无任何文件」。改为 `*/*` 打开。
- **修复领取按钮**：原先要求必须选非匿名 Cookie，且漏调 `loadScript()` 导致「配置未打开」；
  现在只要求已加载源，缺凭据由源返回明确错误。
- **移除请求域白名单**：源由使用者自己加载，能请求哪些接口应由源决定，
  不再出现「请求目标不在平台接口允许列表」。仍保留两条与凭据安全相关的约束：
  接口请求必须是 HTTPS；跨主机跳转剥离 `Cookie`/`Authorization`。
- **播放控件改为进度条**：本工具只测音频，没有视频画面。移除 `PlayerView` 与 190dp 黑色窗口，
  改为「0:00 / 0:00」时间标签 + 横向进度条，播放时实时推进。`media3-ui` 依赖已不再被引用。
- **去掉内置源**，改为 URL / 文件 / 仓库三种加载（见下）。
- **手动领取按钮**：调用源 `claimRights` action，与自动补领解耦。
- 修复 `showConfigView` 的 async 未 await：原实现同步取 Promise，导致配置页 5 秒超时。
- 下载绕过 CDN 缓存，避免"获取仓库最新源"拉到旧内容。
- “复制网页配置”：网易只输出MUSIC_U，其他网页渠道整理所选Cookie。
- “复制酷狗配置”：输出token/userid与已有的配对设备信息；缺失dfid不伪造。
- 匿名、冲突凭据、缺失字段、不配对设备和超长/多行配置会拒绝复制。
- 剪贴板标记为敏感，应用界面和日志不输出配置值。

## 使用

选择平台 → 本人登录并读取Cookie → 返回验证页 → 选择非匿名来源 → 点击复制 → 粘贴到音流对应源的Cookie输入框。

**本版不再内置任何解析源。** 三种加载方式：

| 入口 | 说明 |
| --- | --- |
| URL 加载 | 粘贴任意 raw / gh-proxy / jsDelivr 链接；留空时按当前平台拼默认仓库地址 |
| 文件加载 | 系统文件选择器读取本地 `.js` |
| 获取仓库最新源 | 一键拉取 `raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/<平台>.js` |

加载成功后显示来源、SHA-256 前 16 位与长度，可直接与仓库文件比对，不是黑盒。下载请求显式绕过 CDN 缓存（raw 有 5 分钟 `max-age`），保证拿到的是当前仓库内容。

未加载源时点播放或领取会明确报错，**不会回退到任何内置脚本**。

「领取额度（手动）」按钮调用源的 `claimRights` action，主动领一次；它与播放时的自动补领互相独立，不影响音流侧的自动逻辑。匿名态下按钮置灰。手动领取会真实消耗当日额度。

复制功能本身仍然不发起网络请求；只有播放/检测/领取动作才会联网。

## 构建与验证

JDK21、Android SDK37、Gradle Wrapper。APK的release构建沿用开发证书签名以保持当前验证器的覆盖更新兼容，证书私钥不在源码包中。这是测试版分发，不是正式生产签名承诺；重新构建者自己的开发证书通常与已发布APK不同。

```zsh
./gradlew :app:testDebugUnitTest :app:assembleRelease :app:lintRelease
node tools/source-fixture-tests.mjs
```

复制参数的8项单元测试使用虚构凭据。播放脚本夹具使用固定本地响应，不访问音乐平台。新复制按钮尚未执行真机点击验收。覆盖安装将重启进程，内存中的酷狗扫码态可能需重新获取，已保存的WebView会话可在有效时重读。

APK：`app/build/outputs/apk/release/app-release.apk`。打包的JS资源已包含在源码中；如需重新生成网易适配器，在`adapters/`使用锁文件安装依赖后运行`node build.mjs`。密码学及压缩第三方许可位于`adapters/licenses/`，并嵌入生成脚本。

许可及来源见[LICENSE](LICENSE)、[THIRD_PARTY.md](THIRD_PARTY.md)。
