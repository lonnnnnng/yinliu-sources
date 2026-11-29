# 音乐源验证器 0.1.2

Android独立验证工具。本人通过平台网页或酷狗概念版扫码登录后，读取当前工具登录会话，复制对应源配置，并验证已有账号权益下的播放地址。包名 `com.lonng.musicverify`，最低Android 8.0。

## 本版新增

- “复制网页配置”：网易只输出MUSIC_U，其他网页渠道整理所选Cookie。
- “复制酷狗配置”：输出token/userid与已有的配对设备信息；缺失dfid不伪造。
- 匿名、冲突凭据、缺失字段、不配对设备和超长/多行配置会拒绝复制。
- 剪贴板标记为敏感，应用界面和日志不输出配置值。

## 使用

选择平台 → 本人登录并读取Cookie → 返回验证页 → 选择非匿名来源 → 点击复制 → 粘贴到音流对应源的Cookie输入框。

本版内嵌的网易与酷狗脚本是 `sources/` 下的**完整生产源**，包含自动补领额度与账号检测，不再是移除领奖的精简版。这意味着在验证器里播放曲目会与音流里一样真实触发补领（每次消耗对应账号的当日额度）。不需要补领时可把配置里的「自动补领」设为关闭，或把次数填 0。

复制功能本身仍然不发起网络请求；只有播放/检测动作才会联网。

## 构建与验证

JDK21、Android SDK37、Gradle Wrapper。APK的release构建沿用开发证书签名以保持当前验证器的覆盖更新兼容，证书私钥不在源码包中。这是测试版分发，不是正式生产签名承诺；重新构建者自己的开发证书通常与已发布APK不同。

```zsh
./gradlew :app:testDebugUnitTest :app:assembleRelease :app:lintRelease
node tools/source-fixture-tests.mjs
```

复制参数的8项单元测试使用虚构凭据。播放脚本夹具使用固定本地响应，不访问音乐平台。新复制按钮尚未执行真机点击验收。覆盖安装将重启进程，内存中的酷狗扫码态可能需重新获取，已保存的WebView会话可在有效时重读。

APK：`app/build/outputs/apk/release/app-release.apk`。打包的JS资源已包含在源码中；如需重新生成网易适配器，在`adapters/`使用锁文件安装依赖后运行`node build.mjs`。密码学及压缩第三方许可位于`adapters/licenses/`，并嵌入生成脚本。

许可及来源见[LICENSE](LICENSE)、[THIRD_PARTY.md](THIRD_PARTY.md)。
