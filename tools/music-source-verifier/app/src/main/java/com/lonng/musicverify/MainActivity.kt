package com.lonng.musicverify

import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.graphics.Bitmap
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ImageView
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.result.contract.ActivityResultContracts
import java.security.MessageDigest
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.net.URI
import java.util.concurrent.atomic.AtomicInteger
import com.google.zxing.BarcodeFormat
import com.google.zxing.MultiFormatWriter
import com.google.zxing.EncodeHintType

@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
class MainActivity : ComponentActivity() {
    private lateinit var root: LinearLayout
    private lateinit var mainPanel: ScrollView
    private lateinit var loginPanel: LinearLayout
    private lateinit var loginWebView: WebView
    private lateinit var runnerWebView: WebView
    private lateinit var providerSpinner: Spinner
    private lateinit var qualitySpinner: Spinner
    private lateinit var cookieSpinner: Spinner
    private lateinit var copyWebConfigButton: Button
    private lateinit var copyKugouConfigButton: Button
    private lateinit var loginStatus: TextView
    private lateinit var traceView: TextView
    private lateinit var resolvedUrlView: TextView
    private lateinit var playbackStatus: TextView
    // long: 本工具只测音频，没有视频画面；不创建 PlayerView，改用进度条 + 时间标签展示播放推进。
    private lateinit var progressBar: android.widget.ProgressBar
    private lateinit var progressTime: TextView
    private lateinit var titleField: EditText
    private lateinit var singerField: EditText
    private lateinit var durationField: EditText
    private lateinit var songIdField: EditText
    private lateinit var hashField: EditText
    private lateinit var albumIdField: EditText
    private lateinit var contentIdField: EditText
    private lateinit var copyrightIdField: EditText
    private lateinit var keywordField: EditText
    private lateinit var searchStatus: TextView
    private lateinit var advancedPanel: LinearLayout
    private lateinit var loginPageStatus: TextView
    private lateinit var loginDomain: TextView
    private lateinit var qrImage: ImageView
    // long: 源不再内置，改为从 URL 或本地文件加载；同时保留"从仓库取最新"的一键入口。
    private lateinit var sourceUrlField: EditText
    private lateinit var sourceStatus: TextView
    private lateinit var claimButton: Button
    private var loadedSourceText: String? = null
    private var loadedSourceLabel: String = ""
    private var loadedSourceSha: String = ""
    private val actionButtons = mutableListOf<Button>()
    private var busy = false
    private var loginJob: Job? = null
    private var selectedTrack: TestTrack? = null
    private var playingTrackDuration = 0L
    private var playbackRejected = false
    private var playingProvider: Provider? = null
    private val fieldLabels = mutableMapOf<EditText, TextView>()

    private val providerCookies = mutableMapOf<String, List<CookieCandidate>>()
    private var selectedCandidates = listOf(CookieCandidate("匿名（不带 Cookie）", "", ""))
    private var lastResolvedUrl: String? = null
    private var initWaiter: CompletableDeferred<JSONObject>? = null
    private var configWaiter: CompletableDeferred<JSONObject>? = null
    private var configSavedWaiter: CompletableDeferred<JSONObject>? = null
    private val requestWaiters = mutableMapOf<Long, CompletableDeferred<JSONObject>>()
    private val requestSequence = AtomicInteger(1)
    private val mainHandler = Handler(Looper.getMainLooper())
    private var progressWatcher: Runnable? = null
    private var player: ExoPlayer? = null
    private lateinit var bridge: RunnerBridge
    private val kugouQr = KugouQrLogin()
    private var activeQrSession: KugouQrLogin.Session? = null

    private val currentProvider: Provider
        get() = Providers.all[providerSpinner.selectedItemPosition.coerceIn(0, Providers.all.lastIndex)]

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(246, 247, 249)
        window.navigationBarColor = Color.rgb(246, 247, 249)
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        buildViews()
        onBackPressedDispatcher.addCallback(this) {
            // long: Android 16 返回手势不会调用旧 onBackPressed；登录页需优先返回验证页并取消二维码轮询。
            if (loginPanel.visibility == View.VISIBLE) closeLogin()
            else {
                isEnabled = false
                onBackPressedDispatcher.onBackPressed()
                isEnabled = true
            }
        }
        bridge = RunnerBridge(
            webView = runnerWebView,
            onTrace = ::appendTrace,
            onInitialized = { initWaiter?.complete(it) },
            onConfigView = { configWaiter?.complete(it) },
            onConfigSaved = { configSavedWaiter?.complete(it) },
            onCompleted = { id, result -> requestWaiters.remove(id)?.complete(result) },
        )
        runnerWebView.addJavascriptInterface(bridge, "NativeBridge")
        configureRunnerWebView()
        configureLoginWebView()
        initializePlayer()
        refreshProviderControls()
        runnerWebView.loadUrl("https://appassets.musicverify/assets/runner/index.html")
        appendTrace("验证环境初始化；Cookie 仅保存在当前进程和本工具 WebView 会话中")
    }

    private fun buildViews() {
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(246, 247, 249))
            setPadding(dp(16), dp(12), dp(16), dp(10))
        }
        val heading = TextView(this).apply {
            text = "音乐源真机验证器"
            textSize = 23f
            setTextColor(Color.rgb(28, 34, 43))
            setPadding(0, dp(4), 0, dp(2))
        }
        root.addView(heading, matchWrap())
        val subheading = TextView(this).apply {
            text = "登录态 → 解析 URL → Media3 实播；诊断信息会自动脱敏"
            textSize = 13f
            setTextColor(Color.rgb(88, 96, 108))
            setPadding(0, 0, 0, dp(10))
        }
        root.addView(subheading, matchWrap())

        mainPanel = ScrollView(this)
        val content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        mainPanel.addView(content)
        root.addView(mainPanel, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

        content.addView(label("平台"))
        providerSpinner = Spinner(this)
        providerSpinner.adapter = adapter(Providers.all.map { it.title })
        content.addView(providerSpinner, matchWrap())
        providerSpinner.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) = Unit
            override fun onItemSelected(parent: android.widget.AdapterView<*>?, view: View?, position: Int, id: Long) {
                refreshProviderControls()
            }
        }

        // long: 源入口放在平台之上，因为"用哪份 JS"比"测哪个平台"更靠前；
        // 不再内置任何脚本，加载成功后显示来源与 SHA-256，避免黑盒。
        content.addView(label("解析源（URL 或本地文件，不内置）"))
        val sourceActions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        sourceActions.addView(button("URL 加载") { loadSourceFromUrl() }, LinearLayout.LayoutParams(0, dp(48), 1f))
        sourceActions.addView(button("文件加载") { pickSourceFile() }, LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginStart = dp(8) })
        content.addView(sourceActions, matchWrap().apply { topMargin = dp(4) })
        content.addView(button("获取仓库最新源") { loadLatestFromRepo() }, matchWrap().apply { topMargin = dp(4) })
        sourceUrlField = field(content, "源 URL（也可填仓库 raw 链接）", "留空时用默认仓库地址")
        sourceStatus = label("尚未加载解析源；请先加载 URL、文件或仓库最新源。")
        content.addView(sourceStatus)

        val authActions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        authActions.addView(button("登录并读取 Cookie") { openLogin() }, LinearLayout.LayoutParams(0, dp(48), 1f))
        authActions.addView(button("重读本地登录态") { readCookies() }, LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginStart = dp(8) })
        content.addView(authActions, matchWrap().apply { topMargin = dp(8) })
        loginStatus = label("未读取登录态；也可先测匿名解析。")
        content.addView(loginStatus)
        content.addView(label("本次测试使用的 Cookie 来源（只显示来源和数量，不显示值）"))
        cookieSpinner = Spinner(this)
        cookieSpinner.adapter = adapter(listOf("匿名（不带 Cookie）"))
        content.addView(cookieSpinner, matchWrap())

        val copyActions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        copyWebConfigButton = button("复制网页配置") { copySourceConfig(kugou = false) }
        copyKugouConfigButton = button("复制酷狗配置") { copySourceConfig(kugou = true) }
        copyActions.addView(copyWebConfigButton, LinearLayout.LayoutParams(0, dp(48), 1f))
        copyActions.addView(copyKugouConfigButton, LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginStart = dp(8) })
        content.addView(copyActions, matchWrap())
        content.addView(label("选择非匿名登录态后复制，粘贴到音流对应源的 Cookie 输入框。"))
        cookieSpinner.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) { updateCopyButtons(); updateClaimButton() }
            override fun onItemSelected(parent: android.widget.AdapterView<*>?, view: View?, position: Int, id: Long) { updateCopyButtons(); updateClaimButton() }
        }
        updateCopyButtons()

        val clearButton = button("清除本工具全部网页登录态") { confirmClearCookies() }
        content.addView(clearButton, matchWrap().apply { topMargin = dp(4) })

        content.addView(label("请求音质"))
        qualitySpinner = Spinner(this)
        content.addView(qualitySpinner, matchWrap())
        content.addView(label("测试曲目信息"))
        keywordField = field(content, "歌曲或歌手", "输入后搜索并选择歌曲")
        content.addView(button("搜索歌曲") { searchTracks() }, matchWrap())
        searchStatus = label("先搜索并选歌，或展开高级参数手动填写。")
        content.addView(searchStatus)
        advancedPanel = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; visibility = View.GONE }
        content.addView(button("展开 / 收起歌曲高级参数") {
            advancedPanel.visibility = if (advancedPanel.visibility == View.VISIBLE) View.GONE else View.VISIBLE
        }, matchWrap())
        content.addView(advancedPanel, matchWrap())
        titleField = field(advancedPanel, "歌曲名", "例如：测试歌曲")
        singerField = field(advancedPanel, "歌手", "可留空")
        durationField = field(advancedPanel, "完整时长（秒）", "例如：240", number = true)
        songIdField = field(advancedPanel, "平台歌曲 ID / songmid", "对应渠道的歌曲标识")
        hashField = field(advancedPanel, "酷狗 hash", "32 位十六进制，仅酷狗需要")
        albumIdField = field(advancedPanel, "专辑 ID", "可留空")
        contentIdField = field(advancedPanel, "咪咕 contentId", "可留空；留空时按标题搜索")
        copyrightIdField = field(advancedPanel, "咪咕 copyrightId", "可留空")

        content.addView(button("获取真实播放 URL 并播放") { runSourceTest() }, matchWrap().apply {
            topMargin = dp(10)
            bottomMargin = dp(8)
        })
        claimButton = button("领取额度（手动）") { claimRightsManually() }
        content.addView(claimButton, matchWrap().apply { topMargin = dp(4) })
        content.addView(label("手动领取一次：与播放时的自动补领互相独立，不会改变播放路径行为。"))
        resolvedUrlView = label("尚未解析 URL")
        content.addView(resolvedUrlView)
        content.addView(button("查看/复制本次完整 URL") { showResolvedUrl() }, matchWrap())

        progressTime = TextView(this).apply {
            text = "0:00 / 0:00"
            textSize = 13f
            setTextColor(Color.rgb(45, 54, 66))
            setPadding(0, dp(6), 0, dp(2))
        }
        content.addView(progressTime, matchWrap())
        progressBar = android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 1000
            progress = 0
        }
        content.addView(progressBar, matchWrap())
        playbackStatus = label("播放器尚未开始")
        content.addView(playbackStatus)

        content.addView(label("脱敏请求诊断（仅保存在当前界面内存中）"))
        traceView = TextView(this).apply {
            textSize = 12f
            setTextColor(Color.rgb(45, 54, 66))
            setBackgroundColor(Color.rgb(235, 238, 242))
            setPadding(dp(10), dp(8), dp(10), dp(8))
            minHeight = dp(100)
        }
        content.addView(traceView, matchWrap())

        loginPanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
        }
        val loginActions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        loginActions.addView(button("返回验证页") { closeLogin() }, LinearLayout.LayoutParams(0, dp(48), 1f))
        loginActions.addView(button("从此登录页读取 Cookie") { readCookies() }, LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginStart = dp(8) })
        loginPanel.addView(loginActions, matchWrap())
        loginPanel.addView(button("缩小网页，显示完整登录入口") { repeat(4) { loginWebView.zoomOut() } }, matchWrap())
        val loginTitle = TextView(this).apply {
            text = "在下方官方页面完成真实登录。此 WebView 不注入脚本桥，也不会把账号密码交给验证器代码。"
            textSize = 13f
            setTextColor(Color.rgb(72, 81, 94))
            setPadding(0, dp(8), 0, dp(8))
        }
        loginPanel.addView(loginTitle, matchWrap())
        loginDomain = label("")
        loginPanel.addView(loginDomain, matchWrap())
        loginPageStatus = label("正在加载登录页…")
        loginPanel.addView(loginPageStatus, matchWrap())
        qrImage = ImageView(this).apply { visibility = View.GONE; contentDescription = "酷狗概念版登录二维码"; setBackgroundColor(Color.WHITE) }
        loginPanel.addView(qrImage, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(260)))
        loginWebView = WebView(this)
        loginPanel.addView(loginWebView, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        root.addView(loginPanel, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

        // long: LX 桥只附着在本地资源页；外部登录页使用另一个无桥 WebView，避免第三方页面调用原生接口。
        runnerWebView = WebView(this).apply {
            alpha = 0.01f
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        root.addView(runnerWebView, LinearLayout.LayoutParams(dp(1), dp(1)))
        setContentView(root)
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars())
            view.setPadding(dp(16) + bars.left, dp(12) + bars.top, dp(16) + bars.right, dp(10) + bars.bottom)
            insets
        }
    }

    private fun configureRunnerWebView() {
        runnerWebView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = false
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            javaScriptCanOpenWindowsAutomatically = false
        }
        runnerWebView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest): WebResourceResponse {
                val uri = request.url
                if (uri.scheme != "https" || uri.host != "appassets.musicverify" || !uri.path.orEmpty().startsWith("/assets/")) {
                    return blockedResource()
                }
                val assetPath = uri.path!!.removePrefix("/assets/")
                val mime = when {
                    assetPath.endsWith(".html") -> "text/html"
                    assetPath.endsWith(".js") -> "application/javascript"
                    else -> "application/octet-stream"
                }
                return try {
                    WebResourceResponse(mime, "UTF-8", assets.open(assetPath))
                } catch (_: Throwable) {
                    blockedResource()
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest): Boolean =
                request.url.host != "appassets.musicverify"
        }
    }

    private fun configureLoginWebView() {
        loginWebView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(false)
            // long: 酷我等站点的移动首页会跳下载页；桌面入口保留网页登录，缩放用于小屏操作。
            userAgentString = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(true)
            builtInZoomControls = true
            displayZoomControls = false
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(loginWebView, true)
        loginWebView.webChromeClient = WebChromeClient()
        loginWebView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest): Boolean {
                val scheme = request.url.scheme
                return scheme != "https" && scheme != "http"
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                loginDomain.text = runCatching { "当前站点：${URI(url.orEmpty()).host.orEmpty()}" }.getOrDefault("登录站点")
                setAuthStatus("登录页面已加载；完成登录后点上方“从此登录页读取 Cookie”。")
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: android.webkit.WebResourceError?) {
                if (request?.isForMainFrame == true) setAuthStatus("登录页加载失败（${error?.errorCode}）；可返回后重新打开。")
            }
        }
    }

    private fun initializePlayer() {
        player?.release()
        val provider = currentProvider
        val httpFactory = DefaultHttpDataSource.Factory()
            .setUserAgent(provider.mediaUserAgent())
            .setDefaultRequestProperties(mapOf("Referer" to provider.mediaReferer()))
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(30_000)
            .setAllowCrossProtocolRedirects(true)
        player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(httpFactory))
            .build()
            .also { instance ->
                // long: 音频场景不需要画面，不绑定任何 PlayerView；进度由 watchPlayback 单独驱动。
                instance.addListener(object : Player.Listener {
                    override fun onPlaybackStateChanged(playbackState: Int) {
                        if (playbackState == Player.STATE_READY && rejectShortMedia(instance)) return
                        if (playbackRejected) return
                        val state = when (playbackState) {
                            Player.STATE_BUFFERING -> "缓冲中"
                            Player.STATE_READY -> "媒体已就绪"
                            Player.STATE_ENDED -> "播放结束"
                            else -> "空闲"
                        }
                        playbackStatus.text = state
                    }

                    override fun onIsPlayingChanged(isPlaying: Boolean) {
                        if (isPlaying) watchPlayback(instance)
                    }

                    override fun onPlayerError(error: PlaybackException) {
                        val httpCode = findHttpStatus(error)
                        val detail = if (httpCode != null) "HTTP $httpCode" else "Media3 ${error.errorCodeName}"
                        playbackStatus.text = "播放失败：$detail"
                        appendTrace("播放器错误：$detail")
                    }
                })
            }
    }

    private fun refreshProviderControls() {
        runCatching { updateClaimButton() }
        val provider = currentProvider
        progressWatcher?.let(mainHandler::removeCallbacks)
        progressWatcher = null
        player?.stop()
        player?.clearMediaItems()
        playingProvider = null
        playbackRejected = false
        playbackStatus.text = "播放器尚未开始"
        val qualityAdapter = adapter(provider.qualities)
        qualitySpinner.adapter = qualityAdapter
        qualitySpinner.setSelection(0)
        songIdField.hint = provider.idLabel
        setFieldVisible(hashField, provider.sourceId == "kg")
        setFieldVisible(albumIdField, provider.sourceId == "kg")
        setFieldVisible(contentIdField, provider.sourceId == "mg")
        setFieldVisible(copyrightIdField, provider.sourceId == "mg")
        selectedTrack = null
        listOf(titleField, singerField, durationField, songIdField, hashField, albumIdField, contentIdField, copyrightIdField).forEach { it.setText("") }
        searchStatus.text = "在${provider.title}搜索并选择要验证的歌曲。"
        lastResolvedUrl = null
        resolvedUrlView.text = "尚未解析 URL"
        refreshCookieCandidates(provider.sourceId)
    }

    private fun refreshCookieCandidates(sourceId: String) {
        selectedCandidates = providerCookies[sourceId] ?: listOf(CookieCandidate("匿名（不带 Cookie）", "", ""))
        cookieSpinner.adapter = adapter(selectedCandidates.map { it.label })
        // long: 每轮默认匿名；账号 Cookie 需要使用者在候选列表中主动选择，避免无意带登录态测试。
        cookieSpinner.setSelection(0)
        val available = selectedCandidates.count { it.value.isNotBlank() }
        loginStatus.text = if (available > 0) "内存中有 $available 种 Cookie 候选；不会显示或写入日志。" else "未读取登录态；可先测试匿名解析。"
        updateCopyButtons()
    }

    // long: 是否需要账号由源自己判定（有的源从配置项取 uid，不依赖 Cookie），
    // 因此这里只要求已加载解析源；缺凭据时由源返回明确错误，不用界面猜。
    private fun updateClaimButton() {
        claimButton.isEnabled = !busy && !loadedSourceText.isNullOrBlank()
    }

    private fun updateCopyButtons() {
        if (!::copyWebConfigButton.isInitialized || !::copyKugouConfigButton.isInitialized) return
        val selected = selectedCandidates.getOrNull(cookieSpinner.selectedItemPosition)?.value.orEmpty()
        val canCopy = !busy && selected.isNotBlank()
        copyWebConfigButton.isEnabled = canCopy && currentProvider.sourceId != "kg"
        copyKugouConfigButton.isEnabled = canCopy && currentProvider.sourceId == "kg"
    }

    private fun copySourceConfig(kugou: Boolean) {
        if (busy) return
        val provider = currentProvider
        val selected = selectedCandidates.getOrNull(cookieSpinner.selectedItemPosition)?.value.orEmpty()
        val exported = try {
            require(kugou == (provider.sourceId == "kg")) { "请切换到对应平台后复制配置" }
            if (kugou) SourceConfigExport.kugou(selected) else SourceConfigExport.web(provider.sourceId, selected)
        } catch (error: IllegalArgumentException) {
            Toast.makeText(this, error.message ?: "配置不完整，未复制", Toast.LENGTH_LONG).show()
            return
        }
        // long: 先完整校验再改剪贴板；敏感标记让支持的系统隐藏预览，凭据不进入界面或诊断日志。
        val clip = ClipData.newPlainText("${provider.title}音源配置", exported)
        clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
        try {
            (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(clip)
            val message = if (kugou) "已复制酷狗配置，粘贴到音流的 Cookie 输入框；MID / dfid 单独项可留空"
                else "已复制网页配置，粘贴到音流对应源的 Cookie 输入框"
            Toast.makeText(this, message, Toast.LENGTH_LONG).show()
        } catch (_: RuntimeException) {
            Toast.makeText(this, "系统剪贴板暂不可用，请重试", Toast.LENGTH_LONG).show()
        }
    }

    private fun openLogin() {
        if (busy) return
        val provider = currentProvider
        mainPanel.visibility = View.GONE
        loginPanel.visibility = View.VISIBLE
        loginWebView.visibility = View.VISIBLE
        qrImage.visibility = View.GONE
        if (provider.sourceId == "kg") {
            setAuthStatus("正在向酷狗概念版二维码接口申请一次性登录凭据…")
            startKugouQrLogin()
        } else {
            loginDomain.text = "登录站点：${URI(provider.loginUrl).host}"
            loginWebView.setInitialScale(30)
            loginWebView.loadUrl(provider.loginUrl)
            setAuthStatus("正在打开 ${provider.title} 官方登录页…")
        }
    }

    private fun closeLogin() {
        loginJob?.cancel()
        activeQrSession = null
        loginWebView.stopLoading()
        loginPanel.visibility = View.GONE
        mainPanel.visibility = View.VISIBLE
        refreshCookieCandidates(currentProvider.sourceId)
    }

    private fun readCookies() {
        val provider = currentProvider
        val manager = CookieManager.getInstance()
        manager.flush()
        val candidates = mutableListOf(CookieCandidate("匿名（不带 Cookie）", "", ""))
        val seen = mutableSetOf<String>()
        val apiCookies = provider.apiCookieUrls.mapNotNull { url ->
            val cookie = runCatching { manager.getCookie(url).orEmpty().trim() }.getOrDefault("")
            if (cookie.isBlank()) return@mapNotNull null
            val host = URI(url).host.orEmpty()
            val label = "接口域 $host（${cookiePairCount(cookie)} 项）"
            if (seen.add(cookie)) candidates += CookieCandidate(label, cookie, host)
            cookie
        }
        if (apiCookies.size > 1) {
            val combined = mergeCookies(apiCookies)
            if (combined.isNotBlank() && seen.add(combined)) {
                candidates += CookieCandidate("合并接口域 Cookie（${cookiePairCount(combined)} 项）", combined, "多个 API 域")
            }
        }
        val siteCookie = runCatching { manager.getCookie(provider.loginOrigin).orEmpty().trim() }.getOrDefault("")
        if (siteCookie.isNotBlank() && seen.add(siteCookie)) {
            candidates += CookieCandidate("网页登录域 ${URI(provider.loginOrigin).host}（${cookiePairCount(siteCookie)} 项）", siteCookie, URI(provider.loginOrigin).host.orEmpty())
        }

        val previous = providerCookies[provider.sourceId].orEmpty().firstOrNull { it.label.startsWith("酷狗概念版二维码登录态") }
        if (provider.sourceId == "kg" && previous != null && seen.add(previous.value)) candidates += previous
        providerCookies[provider.sourceId] = candidates
        refreshCookieCandidates(provider.sourceId)
        if (candidates.count { it.value.isNotBlank() } == 0) {
            setAuthStatus("当前登录页在目标 API 域没有可读 Cookie；可切换到网页登录域候选或继续测匿名。")
        } else {
            setAuthStatus("读取到 ${candidates.count { it.value.isNotBlank() }} 种 Cookie 候选；值只在内存中，不显示、不落盘。")
        }
        loginPageStatus.text = loginStatus.text
        if (loginPanel.visibility == View.VISIBLE) {
            Toast.makeText(this, loginStatus.text, Toast.LENGTH_LONG).show()
        }
    }

    private fun startKugouQrLogin() {
        loginJob?.cancel()
        loginJob = lifecycleScope.launch {
            try {
                val (session, qrUrl) = withContext(Dispatchers.IO) { kugouQr.createSession() }
                activeQrSession = session
                // long: H5 是扫码后的授权页；登录端应把其 URL 编码成二维码供官方 App 扫描。
                val matrix = withContext(Dispatchers.Default) {
                    MultiFormatWriter().encode(qrUrl, BarcodeFormat.QR_CODE, 650, 650, mapOf(EncodeHintType.MARGIN to 2))
                }
                val pixels = IntArray(650 * 650) { index -> if (matrix[index % 650, index / 650]) Color.BLACK else Color.WHITE }
                qrImage.setImageBitmap(Bitmap.createBitmap(pixels, 650, 650, Bitmap.Config.ARGB_8888))
                qrImage.visibility = View.VISIBLE
                loginWebView.visibility = View.GONE
                loginDomain.text = "二维码由 login-user.kugou.com 下发的 key 在本机生成"
                setAuthStatus("请用酷狗概念版 App 扫码确认；也可截屏后在官方 App 扫一扫中选择图片。")
                appendTrace("酷狗概念版二维码申请成功（实验性第一方登录协议）")
                repeat(80) {
                    delay(1500)
                    when (val result = withContext(Dispatchers.IO) { kugouQr.poll(session) }) {
                        KugouQrLogin.PollResult.Waiting -> Unit
                        KugouQrLogin.PollResult.Expired -> {
                            setAuthStatus("酷狗二维码已过期；重新点登录以获取新二维码。")
                            appendTrace("酷狗二维码过期")
                            return@launch
                        }
                        KugouQrLogin.PollResult.Rejected -> {
                            setAuthStatus("酷狗二维码状态无法识别；检查登录页后可重试。")
                            appendTrace("酷狗二维码状态响应异常")
                            return@launch
                        }
                        is KugouQrLogin.PollResult.Authorized -> {
                            val webCookie = runCatching {
                                CookieManager.getInstance().getCookie("https://gateway.kugou.com/v5/url").orEmpty()
                            }.getOrDefault("")
                            val finalCookie = mergeCookies(listOf(result.cookie, webCookie))
                            val candidates = listOf(
                                CookieCandidate("匿名（不带 Cookie）", "", ""),
                                CookieCandidate("酷狗概念版二维码登录态（${cookiePairCount(finalCookie)} 项）", finalCookie, "login-user.kugou.com"),
                            )
                            providerCookies["kg"] = candidates
                            refreshCookieCandidates("kg")
                            setAuthStatus("酷狗扫码登录已确认；token 和 userid 已保存在内存中，可返回解析测试。")
                            appendTrace("酷狗概念版扫码授权成功；账号字段已隐藏")
                            Toast.makeText(this@MainActivity, "酷狗概念版登录态已就绪", Toast.LENGTH_LONG).show()
                            return@launch
                        }
                    }
                }
                setAuthStatus("轮询超时；若手机未确认登录，可重新申请二维码。")
                appendTrace("酷狗二维码轮询超时")
            } catch (error: Throwable) {
                if (error is CancellationException) throw error
                setAuthStatus("酷狗扫码登录未完成：${safeMessage(error.message)}")
                appendTrace("酷狗登录请求失败：${safeMessage(error.message)}")
            }
        }
    }

    private fun runSourceTest() {
        if (busy) return
        val provider = currentProvider
        val selectedCookie = selectedCandidates.getOrNull(cookieSpinner.selectedItemPosition)?.value.orEmpty()
        val quality = qualitySpinner.selectedItem?.toString().orEmpty()
        var activeRequestId: Long? = null
        lifecycleScope.launch {
            try {
                setBusy(true)
                lastResolvedUrl = null
                resolvedUrlView.text = "正在解析…"
                progressWatcher?.let(mainHandler::removeCallbacks)
                player?.stop()
                player?.clearMediaItems()
                playbackRejected = false
                traceView.text = ""
                appendTrace("开始 ${provider.title} · $quality · Cookie=${if (selectedCookie.isBlank()) "匿名" else "已配置候选"}")
                if (provider.sourceId == "mg") {
                    val music = buildPayload(provider, quality).getJSONObject("info").getJSONObject("musicInfo")
                    val candidate = TestTrack(titleField.text.toString(), singerField.text.toString(), durationField.text.toString().toLongOrNull() ?: 0, music)
                    val verified = withContext(Dispatchers.IO) { TrackSearch(::appendTrace).verifyTrack(provider, candidate, selectedCookie) }
                    chooseTrack(verified)
                    appendTrace("咪咕所选 contentId 详情已核对；完整时长 ${verified.seconds}s")
                }
                val initialized = loadScript(provider)
                val sources = initialized.optJSONObject("sources") ?: JSONObject()
                require(sources.has(provider.sourceId)) { "脚本未注册 ${provider.sourceId} 播放能力" }
                configureScript(provider, selectedCookie)
                val payload = buildPayload(provider, quality)
                val requestId = requestSequence.getAndIncrement().toLong()
                activeRequestId = requestId
                val waiter = CompletableDeferred<JSONObject>()
                requestWaiters[requestId] = waiter
                val payloadText = JSONObject.quote(payload.toString())
                runnerWebView.evaluateJavascript("window.__lx_invoke_request__($requestId,$payloadText);", null)
                val result = withTimeout(45_000) { waiter.await() }
                requestWaiters.remove(requestId)
                if (!result.optBoolean("ok")) throw IllegalStateException(result.optString("error", "解析失败"))
                val url = result.optString("url")
                require(url.startsWith("https://") || url.startsWith("http://")) { "解析脚本没有返回 HTTP(S) 播放地址" }
                lastResolvedUrl = url
                resolvedUrlView.text = "已解析：${safeUrl(url)}"
                appendTrace("播放 URL 已返回：${safeUrl(url)}")
                startPlayback(url)
            } catch (error: Throwable) {
                if (error is CancellationException && error !is kotlinx.coroutines.TimeoutCancellationException) throw error
                appendTrace("${provider.title} 验证失败：${safeMessage(error.message)}")
                resolvedUrlView.text = "未取得可播放 URL"
                playbackStatus.text = "解析失败或尚未开始播放"
                Toast.makeText(this@MainActivity, safeMessage(error.message), Toast.LENGTH_LONG).show()
            } finally {
                activeRequestId?.let(requestWaiters::remove)
                setBusy(false)
            }
        }
    }

    // ---- 解析源加载（URL / 文件 / 仓库最新）----
    private val repoBase = "https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/"
    private val defaultRepoFiles = mapOf("wy" to "netease.js", "kg" to "kugou-concept.js",
        "kw" to "kuwo.js", "tx" to "qqmusic.js", "mg" to "migu.js")

    private val pickSourceFile = registerForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri == null) return@registerForActivityResult
        lifecycleScope.launch {
            try {
                val text = withContext(Dispatchers.IO) { contentResolver.openInputStream(uri)?.use { it.readBytes().toString(Charsets.UTF_8) } }
                    ?: error("无法读取所选文件")
                val name = queryDisplayName(uri) ?: "本地文件"
                loadSourceText(text, "文件：$name")
            } catch (error: Throwable) {
                if (error is CancellationException) throw error
                sourceStatus.text = "文件加载失败：${safeMessage(error.message)}"
            }
        }
    }

    private fun pickSourceFile() {
        // long: 系统文件选择器按 MIME 过滤，Android 常把 .js 归为 application/octet-stream
        // 或干脆识别不出类型，导致用 application/javascript 打开时"下载"目录显示为空。
        // 这里直接用 */* 打开，选中后再由加载流程校验内容。
        try { pickSourceFile.launch("*/*") }
        catch (_: Throwable) { pickSourceFile.launch("application/javascript") }
    }

    private fun loadSourceFromUrl() {
        val input = sourceUrlField.text.toString().trim()
        val url = input.ifBlank { repoBase + (defaultRepoFiles[currentProvider.sourceId] ?: "netease.js") }
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            sourceStatus.text = "URL 必须是 http/https"
            return
        }
        lifecycleScope.launch {
            try {
                sourceStatus.text = "正在下载…"
                val text = withContext(Dispatchers.IO) { downloadSource(url) }
                loadSourceText(text, "URL：${url.take(96)}")
            } catch (error: Throwable) {
                if (error is CancellationException) throw error
                sourceStatus.text = "URL 加载失败：${safeMessage(error.message)}"
            }
        }
    }

    // long: 一键取仓库最新源：直接拼接当前平台的 raw 地址，避免手输。
    private fun loadLatestFromRepo() {
        val file = defaultRepoFiles[currentProvider.sourceId]
        if (file == null) { sourceStatus.text = "当前平台没有对应的仓库源"; return }
        val url = repoBase + file
        sourceUrlField.setText(url)
        lifecycleScope.launch {
            try {
                sourceStatus.text = "正在获取仓库最新源…"
                val text = withContext(Dispatchers.IO) { downloadSource(url) }
                loadSourceText(text, "仓库：$file")
            } catch (error: Throwable) {
                if (error is CancellationException) throw error
                sourceStatus.text = "获取仓库源失败：${safeMessage(error.message)}"
            }
        }
    }

    private fun downloadSource(url: String): String {
        // long: raw.githubusercontent 有 5 分钟 CDN 缓存，必须显式绕过，
        // 否则"获取仓库最新源"会拉到旧内容而不自知（本轮实测就命中了这个坑）。
        val request = okhttp3.Request.Builder()
            .url(url)
            .header("Cache-Control", "no-cache, no-store, max-age=0")
            .header("Pragma", "no-cache")
            .get()
            .build()
        val client = okhttp3.OkHttpClient.Builder()
            .connectTimeout(20, java.util.concurrent.TimeUnit.SECONDS)
            .readTimeout(20, java.util.concurrent.TimeUnit.SECONDS)
            // long: 客户端侧也不留缓存，保证每次点击都是真实拉取。
            .cache(null)
            .build()
        client.newCall(request).execute().use { response ->
            check(response.isSuccessful) { "HTTP ${response.code}" }
            val body = response.body?.string().orEmpty()
            check(body.isNotBlank()) { "下载内容为空" }
            check(body.length <= 4 * 1024 * 1024) { "脚本超过 4MB 上限" }
            return body
        }
    }

    private fun loadSourceText(text: String, label: String) {
        lifecycleScope.launch {
            try {
                loadedSourceText = text
                loadedSourceLabel = label
                loadedSourceSha = sha256(text)
                sourceStatus.text = "已加载 $label\nSHA-256 ${loadedSourceSha.take(16)}…  长度 ${text.length} 字节"
                appendTrace("解析源已加载：$label（SHA-256 ${loadedSourceSha.take(16)}）")
                // long: 领取按钮的可用性取决于"是否已加载源"，加载成功后要立即刷新。
                updateClaimButton()
            } catch (error: Throwable) {
                if (error is CancellationException) throw error
                sourceStatus.text = "加载失败：${safeMessage(error.message)}"
            }
        }
    }

    private fun sha256(text: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    private fun queryDisplayName(uri: Uri): String? = runCatching {
        contentResolver.query(uri, null, null, null, null)?.use { cursor ->
            val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (index >= 0 && cursor.moveToFirst()) cursor.getString(index) else null
        }
    }.getOrNull()

    // long: 手动领取一次，走源的 claimRights action；音流从不发这个 action，因此与自动补领完全解耦。
    private fun claimRightsManually() {
        if (busy) return
        val provider = currentProvider
        // long: 不再要求"必须选了非匿名 Cookie"——有的源从配置项取账号标识。
        // 缺凭据时由源返回明确错误，界面不替它猜。
        val selectedCookie = selectedCandidates.getOrNull(cookieSpinner.selectedItemPosition)?.value.orEmpty()
        lifecycleScope.launch {
            try {
                setBusy(true)
                appendTrace("手动领取开始 · ${provider.title}")
                ensureSourceLoaded(provider)
                // long: 领取与播放一样要先把脚本注入运行时；漏掉这一步会得到"配置未打开"。
                val initialized = loadScript(provider)
                val sources = initialized.optJSONObject("sources") ?: JSONObject()
                require(sources.has(provider.sourceId)) { "脚本未注册 ${provider.sourceId} 能力" }
                configureScript(provider, selectedCookie)
                // long: claimRights 不需要曲目信息，传最小合法 info 即可。
                val payload = JSONObject().put("source", provider.sourceId).put("action", "claimRights")
                    .put("info", JSONObject().put("type", "128k").put("musicInfo", JSONObject()))
                val requestId = requestSequence.getAndIncrement().toLong()
                val waiter = CompletableDeferred<JSONObject>()
                requestWaiters[requestId] = waiter
                runnerWebView.evaluateJavascript("window.__lx_invoke_request__($requestId,${JSONObject.quote(payload.toString())});", null)
                val result = withTimeout(30_000) { waiter.await() }
                requestWaiters.remove(requestId)
                val message = if (result.optBoolean("ok")) result.optString("url") else result.optString("error", "领取失败")
                appendTrace("领取结果：${safeMessage(message)}")
                Toast.makeText(this@MainActivity, safeMessage(message), Toast.LENGTH_LONG).show()
            } catch (error: Throwable) {
                if (error is CancellationException && error !is kotlinx.coroutines.TimeoutCancellationException) throw error
                appendTrace("手动领取失败：${safeMessage(error.message)}")
                Toast.makeText(this@MainActivity, safeMessage(error.message), Toast.LENGTH_LONG).show()
            } finally { setBusy(false) }
        }
    }

    // long: 播放与领取都先确保用户已加载源；未加载时明确报错，不回退到任何内置脚本。
    private suspend fun ensureSourceLoaded(provider: Provider) {
        if (loadedSourceText.isNullOrBlank()) error("尚未加载解析源；请先点「URL 加载」「文件加载」或「获取仓库最新源」")
    }

    private suspend fun loadScript(provider: Provider): JSONObject {
        ensureSourceLoaded(provider)
        initWaiter = CompletableDeferred()
        runnerWebView.evaluateJavascript("window.__lx_reset__();", null)
        // long: 把已加载的脚本文本注入 runner 执行；label 只用于 sourceURL 与诊断，不含凭据。
        val text = JSONObject.quote(loadedSourceText!!)
        val label = JSONObject.quote(loadedSourceLabel)
        runnerWebView.evaluateJavascript("window.__lx_load_source__($text,$label);", null)
        return withTimeout(15_000) { initWaiter!!.await() }.also { initWaiter = null }
    }

    private suspend fun configureScript(provider: Provider, cookie: String) {
        configWaiter = CompletableDeferred()
        runnerWebView.evaluateJavascript("window.__lx_open_config__();", null)
        val view = withTimeout(5_000) { configWaiter!!.await() }.also { configWaiter = null }
        val viewError = view.optString("error")
        check(viewError.isBlank()) { safeMessage(viewError.ifBlank { "脚本未返回配置" }) }
        val fields = view.optJSONArray("config") ?: JSONArray()
        val values = JSONObject()
        for (index in 0 until fields.length()) {
            val field = fields.getJSONObject(index)
            val key = field.optString("key")
            values.put(key, if (key == "cookie") cookie else field.optString("value"))
        }
        configSavedWaiter = CompletableDeferred()
        runnerWebView.evaluateJavascript("window.__lx_save_config__(${JSONObject.quote(values.toString())});", null)
        val result = withTimeout(5_000) { configSavedWaiter!!.await() }.also { configSavedWaiter = null }
        check(result.optBoolean("result", true)) { safeMessage(result.optString("message", "脚本 Cookie 配置未保存")) }
        appendTrace("解析脚本已接收本次 Cookie 候选（不保存到文件）")
    }

    private fun buildPayload(provider: Provider, quality: String): JSONObject {
        // long: 搜索结果里的媒体 MID 等平台字段无法从通用输入框恢复，保留后再用手工字段覆盖。
        val music = selectedTrack?.info?.let { JSONObject(it.toString()) } ?: JSONObject()
        putIfNotBlank(music, "name", titleField.text.toString())
        putIfNotBlank(music, "singer", singerField.text.toString())
        putIfNotBlank(music, "interval", durationField.text.toString())
        putIfNotBlank(music, "songmid", songIdField.text.toString())
        putIfNotBlank(music, "hash", hashField.text.toString())
        putIfNotBlank(music, "albumId", albumIdField.text.toString())
        putIfNotBlank(music, "contentId", contentIdField.text.toString())
        putIfNotBlank(music, "copyrightId", copyrightIdField.text.toString())
        return JSONObject()
            .put("source", provider.sourceId)
            .put("action", "musicUrl")
            .put("info", JSONObject().put("type", quality).put("musicInfo", music))
    }

    private fun startPlayback(url: String) {
        playingProvider = currentProvider
        playbackRejected = false
        playingTrackDuration = durationField.text.toString().toLongOrNull() ?: 0
        initializePlayer()
        val instance = player ?: error("Media3 播放器未初始化")
        progressWatcher?.let(mainHandler::removeCallbacks)
        playbackStatus.text = "正在请求音频流…"
        instance.stop()
        instance.clearMediaItems()
        instance.setMediaItem(MediaItem.fromUri(url))
        instance.prepare()
        instance.playWhenReady = true
        watchPlayback(instance)
    }

    private fun watchPlayback(instance: ExoPlayer) {
        progressWatcher?.let(mainHandler::removeCallbacks)
        var lastReported = -1L
        val watcher = object : Runnable {
            override fun run() {
                if (player !== instance || playbackRejected || rejectShortMedia(instance)) return
                if (instance.isPlaying) {
                    val position = instance.currentPosition
                    val duration = instance.duration.takeIf { it > 0 }?.div(1000) ?: 0
                    val short = duration > 0 && playingTrackDuration > duration + 5
                    // long: 进度条按千分比映射，时长为 0（尚未就绪）时保持 0，避免除零。
                    if (duration > 0) {
                        progressBar.progress = ((position / 1000f) / duration * 1000).toInt().coerceIn(0, 1000)
                    } else {
                        progressBar.progress = 0
                    }
                    progressTime.text = clockOf(position) + " / " + clockOf(duration * 1000L)
                    playbackStatus.text = "正在播放 ${position / 1000}s / ${duration}s" + if (short) " · 时长不足，疑似试听" else " · 完整曲需播至结尾验收"
                    if (position / 1000 >= 3 && position / 10000 > lastReported) {
                        lastReported = position / 10000
                        appendTrace("${playingProvider?.title} · PLAYING · ${position / 1000}s / ${duration}s" + if (short) " · 疑似试听" else "")
                    }
                }
                if (player === instance && instance.playbackState != Player.STATE_ENDED) mainHandler.postDelayed(this, 1000)
            }
        }
        progressWatcher = watcher
        mainHandler.postDelayed(watcher, 1000)
    }

    private fun rejectShortMedia(instance: ExoPlayer): Boolean {
        if (playbackRejected) return true
        val seconds = instance.duration.takeIf { it > 0 }?.div(1000) ?: return false
        // long: 接口可能漏掉试听标记；媒体时长明显短于曲库时长时停止播放，不能把六秒进度当作整曲通过。
        if (playingTrackDuration > 0 && seconds + 5 < playingTrackDuration * 0.85) {
            playbackRejected = true
            instance.pause()
            playbackStatus.text = "验收未通过：媒体 ${seconds}s，曲目 ${playingTrackDuration}s；疑似试听，已停止"
            appendTrace(playbackStatus.text.toString())
            return true
        }
        return false
    }

    private fun showResolvedUrl() {
        val url = lastResolvedUrl ?: run {
            Toast.makeText(this, "还没有播放 URL", Toast.LENGTH_SHORT).show()
            return
        }
        AlertDialog.Builder(this)
            .setTitle("本次临时播放 URL")
            .setMessage(url)
            .setNegativeButton("关闭", null)
            .setPositiveButton("复制") { _, _ ->
                val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(ClipData.newPlainText("临时播放 URL", url))
                Toast.makeText(this, "已复制临时签名 URL；不要公开分享", Toast.LENGTH_LONG).show()
            }
            .show()
    }

    private fun confirmClearCookies() {
        AlertDialog.Builder(this)
            .setTitle("清除本工具登录态？")
            .setMessage("只清除此验证器 WebView 的所有 Cookie，不会影响 Chrome 或音乐平台 App。已读取到内存的 Cookie 也会清除。")
            .setNegativeButton("取消", null)
            .setPositiveButton("清除") { _, _ ->
                providerCookies.clear()
                selectedCandidates = listOf(CookieCandidate("匿名（不带 Cookie）", "", ""))
                CookieManager.getInstance().removeAllCookies {
                    CookieManager.getInstance().flush()
                    refreshCookieCandidates(currentProvider.sourceId)
                    setAuthStatus("已清除本工具 WebView 登录态和内存 Cookie。")
                    appendTrace("已清除本工具内所有登录态")
                }
            }
            .show()
    }

    private fun setBusy(busy: Boolean) {
        this.busy = busy
        runOnUiThread {
            providerSpinner.isEnabled = !busy
            qualitySpinner.isEnabled = !busy
            cookieSpinner.isEnabled = !busy
            actionButtons.forEach { it.isEnabled = !busy }
            updateCopyButtons()
            updateClaimButton()
        }
    }

    private fun setAuthStatus(text: String) {
        loginStatus.text = text
        if (::loginPageStatus.isInitialized) loginPageStatus.text = text
    }

    private fun searchTracks() {
        if (busy) return
        val provider = currentProvider
        val query = keywordField.text.toString().trim()
        val cookie = selectedCandidates.getOrNull(cookieSpinner.selectedItemPosition)?.value.orEmpty()
        (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(keywordField.windowToken, 0)
        lifecycleScope.launch {
            setBusy(true)
            searchStatus.text = "正在${provider.title}搜索…"
            try {
                val tracks = withContext(Dispatchers.IO) { TrackSearch(::appendTrace).search(provider, query, cookie) }
                if (tracks.isEmpty()) {
                    searchStatus.text = "未找到歌曲，请更换关键词。"
                } else {
                    searchStatus.text = "找到 ${tracks.size} 首，请选择歌曲。"
                    AlertDialog.Builder(this@MainActivity).setTitle("选择测试歌曲 · ${provider.title}")
                        .setItems(tracks.map { it.toString() }.toTypedArray()) { _, index -> chooseTrack(tracks[index]) }
                        .setNegativeButton("取消", null).show()
                }
            } catch (error: Throwable) {
                if (error is CancellationException) throw error
                searchStatus.text = "搜索失败：${safeMessage(error.message)}"
                appendTrace("${provider.title}搜索失败：${safeMessage(error.message)}")
            } finally { setBusy(false) }
        }
    }

    private fun chooseTrack(track: TestTrack) {
        selectedTrack = track
        searchStatus.text = "已选：$track"
        titleField.setText(track.name)
        singerField.setText(track.singer)
        durationField.setText(track.seconds.toString())
        songIdField.setText(track.info.optString("songmid"))
        hashField.setText(track.info.optString("hash"))
        albumIdField.setText(track.info.optString("albumId"))
        contentIdField.setText(track.info.optString("contentId"))
        copyrightIdField.setText(track.info.optString("copyrightId"))
        appendTrace("已选曲：${track.name} · ${track.seconds}s")
    }

    private fun appendTrace(message: String) {
        runOnUiThread {
            val line = "• ${message.take(512)}"
            val existing = traceView.text.toString().lineSequence().filter { it.isNotBlank() }.toMutableList()
            existing += line
            traceView.text = existing.takeLast(60).joinToString("\n")
        }
    }

    private fun findHttpStatus(error: Throwable): Int? {
        var current: Throwable? = error
        repeat(8) {
            if (current is androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) return current.responseCode
            current = current?.cause
        }
        return null
    }

    private fun safeUrl(url: String): String = runCatching {
        val uri = URI(url)
        // long: 部分 CDN 把签名放进路径，因此诊断只保留主机，完整 URL 由用户主动打开。
        "${uri.scheme}://${uri.host}/…（路径与参数已隐藏）"
    }.getOrDefault("HTTP URL（内容隐藏）")

    private fun safeMessage(message: String?): String = (message ?: "未知错误")
        .replace(Regex("(?i)(token|cookie|signature|sign|authorization|key)=([^&;\\s]+)"), "$1=[已脱敏]")
        .take(500)

    private fun mergeCookies(values: List<String>): String {
        val result = linkedMapOf<String, String>()
        values.forEach { cookie ->
            cookie.split(';').forEach { part ->
                val index = part.indexOf('=')
                if (index > 0) {
                    val name = part.substring(0, index).trim()
                    val value = part.substring(index + 1).trim()
                    if (name.isNotEmpty() && value.isNotEmpty()) result.putIfAbsent(name, value)
                }
            }
        }
        return result.entries.joinToString("; ") { "${it.key}=${it.value}" }
    }

    private fun cookiePairCount(value: String): Int = value.split(';').count { it.contains('=') }

    private fun adapter(values: List<String>) = ArrayAdapter(this, android.R.layout.simple_spinner_item, values).apply {
        setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
    }

    private fun field(parent: LinearLayout, title: String, hint: String, number: Boolean = false): EditText {
        val titleLabel = label(title)
        parent.addView(titleLabel)
        return EditText(this).apply {
            this.hint = hint
            textSize = 15f
            setSingleLine(true)
            inputType = if (number) InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL else InputType.TYPE_CLASS_TEXT
            setPadding(dp(12), dp(8), dp(12), dp(8))
            fieldLabels[this] = titleLabel
            parent.addView(this, matchWrap())
        }
    }

    private fun setFieldVisible(field: EditText, visible: Boolean) {
        val visibility = if (visible) View.VISIBLE else View.GONE
        field.visibility = visibility
        fieldLabels[field]?.visibility = visibility
    }

    private fun label(text: String) = TextView(this).apply {
        this.text = text
        textSize = 14f
        setTextColor(Color.rgb(44, 52, 64))
        setPadding(0, dp(8), 0, dp(4))
    }

    private fun button(text: String, action: () -> Unit) = Button(this).apply {
        this.text = text
        isAllCaps = false
        textSize = 13f
        setOnClickListener { action() }
        actionButtons += this
    }

    private fun matchWrap() = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    // long: 毫秒转 m:ss；不依赖 Intl / SimpleDateFormat，避免格式化开销。
    private fun clockOf(ms: Long): String {
        val total = (ms / 1000).coerceAtLeast(0)
        return "%d:%02d".format(total / 60, total % 60)
    }
    private fun putIfNotBlank(target: JSONObject, key: String, value: String) {
        val clean = value.trim()
        if (clean.isNotEmpty()) target.put(key, clean)
    }

    private fun blockedResource() = WebResourceResponse(
        "text/plain", "UTF-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)),
    )

    override fun onDestroy() {
        progressWatcher?.let(mainHandler::removeCallbacks)
        player?.release()
        player = null
        loginWebView.stopLoading()
        loginWebView.destroy()
        runnerWebView.removeJavascriptInterface("NativeBridge")
        runnerWebView.destroy()
        providerCookies.clear()
        super.onDestroy()
    }
}
