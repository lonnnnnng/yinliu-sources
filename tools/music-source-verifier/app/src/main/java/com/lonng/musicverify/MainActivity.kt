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
    private lateinit var loginPanel: LinearLayout
    private lateinit var loginWebView: WebView
    private lateinit var runnerWebView: WebView
    // long: 用索引代替 Spinner 持有选择状态；控件层换成胶囊组，业务读写仍是这三个下标。
    private var providerIndex: Int = 0
    private var qualityIndex: Int = 0
    private var cookieIndex: Int = 0
    private var qualityOptions: List<String> = emptyList()
    private lateinit var ui: UiTokens
    private val themeStore by lazy { ThemeStore(this) }
    private lateinit var providerTabs: TabBar
    private lateinit var qualityPills: PillSegmented
    private lateinit var pageHost: android.widget.FrameLayout
    private lateinit var verifyPage: LinearLayout
    private lateinit var verifyScroll: ScrollView
    private lateinit var diagPage: LinearLayout
    private lateinit var settingsPage: ScrollView
    private lateinit var cookiePillHost: LinearLayout
    private lateinit var cookiePills: PillScroller
    private lateinit var copyConfigButton: TextView
    private lateinit var sourceLine: TextView
    private lateinit var diagContent: LinearLayout
    private lateinit var diagPlatformLine: TextView
    private lateinit var diagScroll: ScrollView
    private lateinit var dockSlot: LinearLayout
    private lateinit var dock: DockBar
    private lateinit var loginActionsBar: LinearLayout
    private val traceLines = mutableListOf<TraceLine>()
    private var diagFilterMode = "all"  // all | failures | platform
    private var diagFollowTail = true
    private var currentPage = 0

    /**
     * 每个平台一份独立状态。
     * long: 切换平台不再复用同一套内容——源、登录态候选、选中曲目、解析结果都按平台隔离，
     * 切回来能看到该平台原来的样子，不会互相污染。
     */
    data class ProviderState(
        var cookieIndex: Int = 0,
        var candidates: List<CookieCandidate>? = null,
        var sourceText: String? = null,
        var sourceLabel: String = "",
        var sourceSha: String = "",
        var sourceUrl: String = "",
        var sourceAtMillis: Long = 0,
        var track: TestTrack? = null,
        var qualityIndex: Int = 0,
        var resolvedUrl: String? = null,
        var searchKeyword: String = "",
    )

    private val providerStates = mutableMapOf<String, ProviderState>()
    /** 正在编辑哪个平台的状态槽；切换时用它决定把内容写回谁。 */
    private var savingProviderId: String = Providers.all.first().sourceId

    private fun stateOf(providerId: String): ProviderState =
        providerStates.getOrPut(providerId) { ProviderState() }

    private fun currentState(): ProviderState = stateOf(currentProvider.sourceId)
    private lateinit var trackResultHost: LinearLayout
    private lateinit var actionErrorView: TextView
    private lateinit var urlCard: LinearLayout
    private lateinit var pillProgress: PillProgress
    private lateinit var playPauseIconRef: IconPillButton
    private lateinit var replayIconRef: IconPillButton
    private lateinit var settingsSourceRow: ListRow
    private lateinit var settingsSourceDetail: ListRow
    private lateinit var settingsTraceRow: ListRow
    private lateinit var settingsCookieRow: ListRow
    private lateinit var settingsClearSourceButton: TextView
    private lateinit var loginToolbarTitle: TextView
    private lateinit var traceView: TextView
    private lateinit var resolvedUrlView: TextView
    private lateinit var playbackStatus: TextView
    // long: 本工具只测音频，没有视频画面；不创建 PlayerView，改用进度条 + 时间标签展示播放推进。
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
    private lateinit var claimButton: TextView
    private lateinit var primaryActionButton: TextView
    private lateinit var searchButton: TextView
    private lateinit var searchInputRef: PillInput
    private var loadedSourceText: String? = null
    private var loadedSourceLabel: String = ""
    private var loadedSourceSha: String = ""
    // long: 记录已加载源归属的平台；切换平台后不匹配时必须显式提示，
    // 否则用户会在 QQ 平台下继续用酷我源取址，看起来像"只能加载酷我源"。
    private var loadedSourceProviderId: String = ""
    /** 实际下载用的 URL，配置页/解析源区直接显示它。 */
    private var loadedSourceUrl: String = ""
    // long: PillButton 是 TextView 子类，集合类型放宽到 TextView 才能容纳新胶囊按钮。
    private val actionButtons = mutableListOf<android.widget.TextView>()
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
    /** 脚本注入阶段捕获到的错误原因，用于把"15 秒超时"还原成可读信息。 */
    private var scriptError: String? = null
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
        get() = Providers.all[providerIndex.coerceIn(0, Providers.all.lastIndex)]

    private val currentQuality: String
        get() = qualityOptions.getOrNull(qualityIndex).orEmpty()

    private val selectedCookieValue: String
        get() = selectedCandidates.getOrNull(cookieIndex)?.value.orEmpty()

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
            onScriptError = { message -> scriptError = message },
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
        ui = UiTokens(this, themeStore.forcedDark())
        applySystemBarAppearance()

        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(ui.pageBase)
        }

        // 内容区：三个页面共用一个 FrameLayout 宿主，登录面板覆盖在上面。
        val contentFrame = android.widget.FrameLayout(this)
        root.addView(contentFrame, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

        pageHost = android.widget.FrameLayout(this)
        contentFrame.addView(pageHost, android.widget.FrameLayout.LayoutParams(
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
        ))

        buildVerifyPage()
        buildDiagnosticsPage()
        buildSettingsPage()

        // Dock：悬浮胶囊，3 个目的地；登录面板打开时整条隐藏。
        dockSlot = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = android.view.Gravity.CENTER
            setPadding(ui.dp(21), 0, ui.dp(21), ui.dp(10))
        }
        dock = DockBar(this, ui, listOf(
            Glyph.SHIELD to "验证",
            Glyph.CHART to "诊断",
            Glyph.SETTINGS to "设置",
        )) { index -> switchPage(index) }
        dockSlot.addView(dock, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT,
        ))
        root.addView(dockSlot, matchWrap())

        buildLoginPanel(contentFrame)

        // long: LX 桥只附着在本地资源页；外部登录页使用另一个无桥 WebView，避免第三方页面调用原生接口。
        runnerWebView = WebView(this).apply {
            alpha = 0.01f
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        root.addView(runnerWebView, LinearLayout.LayoutParams(dp(1), dp(1)))

        setContentView(root)
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars())
            view.setPadding(0, bars.top, 0, bars.bottom)
            insets
        }
        switchPage(0)
        refreshSourceReadiness()
    }

    /** 状态栏/导航栏背景与图标随主题，深色下用浅色图标。 */
    private fun applySystemBarAppearance() {
        window.statusBarColor = ui.pageBase
        window.navigationBarColor = ui.pageBase
        val light = if (ui.isDark()) 0 else
            (View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR)
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = light
    }

    /** 切换主题后重建界面（重建 Activity 会丢掉内存态，这里用局部重建保留业务状态）。 */
    private fun applyThemeChange(mode: String) {
        // long: 重建界面期间停止进度轮询，否则旧定时器会去访问尚未初始化的新控件。
        progressWatcher?.let(mainHandler::removeCallbacks)
        progressWatcher = null
        themeStore.setMode(mode)
        ui = UiTokens(this, themeStore.forcedDark())
        applySystemBarAppearance()

        // 重建前保留业务状态
        val keepProvider = providerIndex
        val keepCookie = cookieIndex
        val keepSource = loadedSourceText
        val keepSourceLabel = loadedSourceLabel
        val keepSourceSha = loadedSourceSha
        val keepSourceProvider = loadedSourceProviderId
        val keepTrace = traceLines.toList()
        val keepCandidates = selectedCandidates
        val keepPage = currentPage
        val keepKeyword = if (::keywordField.isInitialized) keywordField.text.toString() else ""

        root.removeAllViews()
        buildViews()

        providerIndex = keepProvider
        providerTabs.select(keepProvider, notify = false)
        selectedCandidates = keepCandidates
        cookieIndex = keepCookie
        loadedSourceText = keepSource
        loadedSourceLabel = keepSourceLabel
        loadedSourceSha = keepSourceSha
        loadedSourceProviderId = keepSourceProvider
        traceLines.clear()
        traceLines.addAll(keepTrace)
        if (::keywordField.isInitialized && keepKeyword.isNotEmpty()) keywordField.setText(keepKeyword)

        refreshCookiePills()
        checkSourceMatchesProvider()
        updateCopyButtons()
        updateClaimButton()
        refreshSettingsFacts()
        renderTrace()
        dock.select(keepPage, notify = false)
        switchPage(keepPage)
    }

    /**
     * 验证页：固定标题 + 平台 tab，下方按「源 / 登录态 / 曲目 / 播放」四组独立排布。
     *
     * long: 每组之间 20dp、组内 10–12dp；区块标题 15/20 w600，说明 13/18，
     * 一个区块最多一个主按钮，其余为次级胶囊或纯文字，避免一堆同等重量的按钮抢注意力。
     */
    private fun buildVerifyPage() {
        verifyPage = column(this)
        pageHost.addView(verifyPage, android.widget.FrameLayout.LayoutParams(
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
        ))

        // 固定头部：标题 + 平台 tab
        val pinned = column(this).apply {
            setPadding(ui.dp(16), ui.dp(16), ui.dp(16), ui.dp(12))
            setBackgroundColor(ui.pageBase)
        }
        verifyPage.addView(pinned, matchWrap())

        pinned.addView(headerBlock(this, ui, getString(R.string.app_name)))
        // long: 页签形式（文字 + 底部指示条），不用胶囊按钮；标签精简到最短可辨识形式。
        providerTabs = TabBar(this, ui, Providers.all.map { it.shortTitle }) { index ->
            providerIndex = index
            switchProvider(index)
        }
        pinned.addView(providerTabs, matchWrap().apply { topMargin = ui.dp(10) })
        // 页签栏底部细分割线，与滚动内容拉开层次
        pinned.addView(View(this).apply {
            setBackgroundColor(ui.divider)
        }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, ui.dpf(0.6f).toInt().coerceAtLeast(1)).apply {
            topMargin = ui.dp(0)
        })

        verifyScroll = ScrollView(this).apply { isFillViewport = true }
        val content = column(this).apply {
            setPadding(ui.dp(16), ui.dp(6), ui.dp(16), ui.dp(96))
        }
        verifyScroll.addView(content)
        verifyPage.addView(verifyScroll, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f,
        ))

        // ═══ 1. 解析源：标题行右侧放按钮，下方一行显示已加载的源 ═══
        val sourceHeader = row(this).apply { gravity = android.view.Gravity.CENTER_VERTICAL }
        sourceHeader.addView(
            UiTokens.textView(this, ui, "解析源", 15f, 20f, ui.textMain, android.graphics.Typeface.BOLD),
            weightRow(1f),
        )
        // long: 按钮宽度按文案自适应，不和标题抢宽度；高度压到 32 与标题行等高。
        sourceHeader.addView(PillButton(this, ui, "获取最新源", "primary", 32) {
            loadLatestFromRepo()
        }, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, ui.dp(32),
        ))
        content.addView(sourceHeader, matchWrapM(ui, top = 12, bottom = 6))

        // long: 只有一行：未获取时写"未获取"，取到后写脚本名。
        sourceLine = UiTokens.textView(this, ui, "未加载", 13f, 18f, ui.textSub)
        content.addView(sourceLine, matchWrapM(ui))

        // ═══ 2. 登录态：三个动作放在标题行右侧，候选在下方 ═══
        val loginHeader = row(this).apply { gravity = android.view.Gravity.CENTER_VERTICAL }
        loginHeader.addView(
            UiTokens.textView(this, ui, "登录态", 15f, 20f, ui.textMain, android.graphics.Typeface.BOLD),
            weightRow(1f),
        )
        loginHeader.addView(PillButton(this, ui, "登录", "primary", 32) { openLogin() }, wrapDp(ui, 32))
        loginHeader.addView(PillButton(this, ui, "重读", "tonal", 32) { readCookies() },
            wrapDp(ui, 32).apply { marginStart = ui.dp(6) })
        copyConfigButton = PillButton(this, ui, "复制", "tonal", 32) {
            copySourceConfig(kugou = currentProvider.sourceId == "kg")
        }
        loginHeader.addView(copyConfigButton, wrapDp(ui, 32).apply { marginStart = ui.dp(6) })
        content.addView(loginHeader, matchWrapM(ui, top = 20, bottom = 8))

        cookiePillHost = column(this)
        content.addView(cookiePillHost, matchWrap())

        // ═══ 3. 测试曲目 ═══
        content.addView(sectionTitle(this, ui, "测试曲目"))
        val trackCard = column(this).apply {
            background = ui.rounded(ui.cardBase, 20)
            setPadding(ui.dp(14), ui.dp(14), ui.dp(14), ui.dp(14))
        }
        content.addView(trackCard, matchWrap())

        // long: 搜索按钮内嵌进输入框，不再单独占一行。
        val searchInput = PillInput(this, ui, "歌曲或歌手", 44)
        searchInput.setLeadingGlyph(Glyph.SEARCH)
        searchButton = searchInput.setTrailingAction("搜索") { searchTracks() }
        searchInput.field.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH) { searchTracks(); true } else false
        }
        trackCard.addView(searchInput, matchWrap())
        keywordField = searchInput.field
        searchInputRef = searchInput

        searchStatus = UiTokens.textView(this, ui, "先搜索并选歌，或展开高级参数手动填写。", 13f, 18f, ui.textSub)
        trackCard.addView(searchStatus, matchWrapM(ui, top = 12))
        trackResultHost = column(this)
        trackCard.addView(trackResultHost, matchWrap())

        // 音质：与曲目同组，作为一行分段
        val qualityRow = row(this).apply { gravity = android.view.Gravity.CENTER_VERTICAL }
        qualityRow.addView(UiTokens.textView(this, ui, "音质", 13f, 18f, ui.textSub).apply {
            layoutParams = LinearLayout.LayoutParams(ui.dp(40), LinearLayout.LayoutParams.WRAP_CONTENT)
        })
        qualityOptions = Providers.all[providerIndex].qualities
        qualityPills = PillSegmented(this, ui, qualityOptions) { index -> qualityIndex = index }
        qualityRow.addView(qualityPills, weightRow(1f))
        trackCard.addView(qualityRow, matchWrapM(ui, top = 14))

        // long: 高级参数不再作为可编辑区域暴露——曲目信息由搜索选中后自动回填，
        // 需要查看时从已选卡片的「更多信息」弹框读。字段实例仍保留（取址逻辑要读它们）。
        val hiddenHost = column(this).apply { visibility = View.GONE }
        trackCard.addView(hiddenHost, LinearLayout.LayoutParams(0, 0))
        titleField = advancedField(hiddenHost, hiddenHost, "歌曲名", "")
        singerField = advancedField(hiddenHost, hiddenHost, "歌手", "")
        durationField = advancedField(hiddenHost, hiddenHost, "完整时长（秒）", "", number = true)
        songIdField = advancedField(hiddenHost, hiddenHost, "平台 ID / songmid", "")
        hashField = advancedField(hiddenHost, hiddenHost, "酷狗 hash", "")
        albumIdField = advancedField(hiddenHost, hiddenHost, "专辑 ID", "")
        contentIdField = advancedField(hiddenHost, hiddenHost, "咪咕 contentId", "")
        copyrightIdField = advancedField(hiddenHost, hiddenHost, "咪咕 copyrightId", "")

        // ═══ 4. 播放：两个动作放在标题行右侧 ═══
        val playHeader = row(this).apply { gravity = android.view.Gravity.CENTER_VERTICAL }
        playHeader.addView(
            UiTokens.textView(this, ui, "播放", 15f, 20f, ui.textMain, android.graphics.Typeface.BOLD),
            weightRow(1f),
        )
        primaryActionButton = PillButton(this, ui, "取址播放", "primary", 32) { runSourceTest() }
        playHeader.addView(primaryActionButton, wrapDp(ui, 32))
        actionButtons += primaryActionButton
        claimButton = PillButton(this, ui, "领取额度", "tonal", 32) { claimRightsManually() }
        playHeader.addView(claimButton, wrapDp(ui, 32).apply { marginStart = ui.dp(6) })
        content.addView(playHeader, matchWrapM(ui, top = 20, bottom = 8))

        actionErrorView = UiTokens.textView(this, ui, "", 13f, 18f, ui.err)
        actionErrorView.visibility = View.GONE
        content.addView(actionErrorView, matchWrapM(ui, top = 12))

        // 播放面板
        val playbackCard = column(this).apply {
            background = ui.rounded(ui.cardBase, 20)
            setPadding(ui.dp(12), ui.dp(10), ui.dp(12), ui.dp(10))
        }
        content.addView(playbackCard, matchWrap().apply { topMargin = ui.dp(12) })

        urlCard = column(this).apply { visibility = View.GONE }
        playbackCard.addView(urlCard, matchWrap())
        resolvedUrlView = UiTokens.textView(this, ui, "", 12f, 18f, ui.textSub, mono = true)
        urlCard.addView(resolvedUrlView, matchWrap())
        val urlActions = row(this)
        urlActions.addView(PillButton(this, ui, "复制地址", "tonal", 34) { copyResolvedUrl() }, weightRow(1f))
        urlActions.addView(PillButton(this, ui, "查看完整", "tonal", 34) { showResolvedUrl() }, weightRow(1f).apply { marginStart = ui.dp(8) })
        urlCard.addView(urlActions, matchWrapM(ui, top = 8))

        // 时间行：左侧时间，右侧两枚纯图标控制（暂停/继续、从头开始）
        val timeRow = row(this).apply { gravity = android.view.Gravity.CENTER_VERTICAL }
        progressTime = UiTokens.textView(this, ui, "0:00 / 0:00", 15f, 20f, ui.textSub, mono = true)
        timeRow.addView(progressTime, weightRow(1f))
        playPauseIconRef = IconPillButton(this, ui, Glyph.PAUSE, 32) { togglePlayPause() }
        timeRow.addView(playPauseIconRef, LinearLayout.LayoutParams(ui.dp(36), ui.dp(36)))
        replayIconRef = IconPillButton(this, ui, Glyph.REPLAY, 32) { restartPlayback() }
        timeRow.addView(replayIconRef, LinearLayout.LayoutParams(ui.dp(36), ui.dp(36)).apply { marginStart = ui.dp(8) })
        playbackCard.addView(timeRow, matchWrapM(ui, top = 8))

        pillProgress = PillProgress(this, ui)
        pillProgress.onSeek = { fraction ->
            val instance = player
            if (instance != null && instance.mediaItemCount > 0 && instance.duration > 0) {
                val target = (instance.duration * fraction).toLong()
                instance.seekTo(target)
                progressTime.text = clockOf(target) + " / " + clockOf(instance.duration)
            }
        }
        playbackCard.addView(pillProgress, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, ui.dp(28),
        ).apply { topMargin = 0 })

        playbackStatus = UiTokens.textView(this, ui, "播放器尚未开始", 13f, 18f, ui.textSub)
        playbackCard.addView(playbackStatus, matchWrapM(ui, top = 6))
    }

    /** 诊断页：筛选栏 + 独立滚动的等宽日志卡。 */
    private fun buildDiagnosticsPage() {
        diagPage = column(this).apply {
            visibility = View.GONE
            setPadding(ui.dp(16), ui.dp(16), ui.dp(16), ui.dp(16))
        }
        pageHost.addView(diagPage, android.widget.FrameLayout.LayoutParams(
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
        ))

        diagPage.addView(headerBlock(this, ui, "请求诊断"))

        // long: 诊断页原本与平台无关，切平台后看不出对应关系；这里显式标注当前平台。
        diagPlatformLine = UiTokens.textView(this, ui, "", 13f, 18f, ui.accentText).apply {
            background = ui.pill(ui.accentBg)
            setPadding(ui.dp(10), ui.dp(4), ui.dp(10), ui.dp(4))
        }
        diagPage.addView(diagPlatformLine, matchWrap().apply { topMargin = ui.dp(10) })

        val filterRow = row(this).apply { gravity = android.view.Gravity.CENTER_VERTICAL }
            .margin(ui, top = 16, bottom = 2)
        val filterPills = PillSegmented(this, ui, listOf("全部", "仅失败", "当前平台")) { index ->
            diagFilterMode = when (index) {
                1 -> "failures"
                2 -> "platform"
                else -> "all"
            }
            renderTrace()
        }
        filterRow.addView(filterPills, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        filterRow.addView(PillButton(this, ui, "复制全部", "tonal", 32) { copyAllTrace() }.apply {
            layoutParams = LinearLayout.LayoutParams(ui.dp(88), ui.dp(36)).apply { marginStart = ui.dp(8) }
        })
        diagPage.addView(filterRow, matchWrap())

        diagScroll = ScrollView(this)
        diagContent = column(this).apply {
            background = ui.rounded(ui.cardBase, 20)
            setPadding(ui.dp(12), ui.dp(12), ui.dp(12), ui.dp(12))
        }
        diagScroll.addView(diagContent)
        diagPage.addView(diagScroll, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f,
        ).apply { topMargin = ui.dp(12) })

        // 兼容旧引用：traceView 指向一个隐藏控件，appendTrace 走 traceLines。
        traceView = UiTokens.textView(this, ui, "", 12f, 18f, ui.textSub, mono = true).apply {
            visibility = View.GONE
        }
        updateDiagPlatformLabel()
        renderTrace()
    }

    /** 设置页：本轮只放说明与既有环境信息，不新增功能。 */
    /**
     * 设置页：只呈现真实状态与既有动作，不新增虚构开关。
     * long: 三组——当前解析源（可清空）、运行环境（只读事实）、数据与隐私（可执行动作）。
     */
    private fun buildSettingsPage() {
        settingsPage = ScrollView(this).apply { visibility = View.GONE }
        val content = column(this).apply { setPadding(ui.dp(16), ui.dp(16), ui.dp(16), ui.dp(96)) }
        settingsPage.addView(content)
        pageHost.addView(settingsPage, android.widget.FrameLayout.LayoutParams(
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
        ))

        content.addView(headerBlock(this, ui, "设置"))

        // —— 当前解析源 ——
        content.addView(sectionTitle(this, ui, "当前解析源"))
        val sourceCard = groupCard(this, ui)
        settingsSourceRow = ListRow(this, ui, Glyph.FOLDER, "未加载解析源")
        sourceCard.addView(settingsSourceRow)
        settingsSourceDetail = ListRow(this, ui, Glyph.CHECK, "SHA-256", subtitle = "尚未加载")
        sourceCard.addView(settingsSourceDetail.divider())
        sourceCard.addView(settingsSourceDetail)
        content.addView(sourceCard, matchWrap())

        val sourceActions = row(this)
        sourceActions.addView(PillButton(this, ui, "重新加载仓库源", "tonal", 36) {
            dock.select(0, notify = false)
            switchPage(0)
            loadLatestFromRepo()
        }, weightRow(1f))
        settingsClearSourceButton = PillButton(this, ui, "清空已加载源", "tonal", 36) {
            clearLoadedSource()
        }
        sourceActions.addView(settingsClearSourceButton, weightRow(1f).apply { marginStart = ui.dp(8) })
        content.addView(sourceActions, matchWrapM(ui, top = 12))

        // —— 运行环境 ——
        content.addView(sectionTitle(this, ui, "运行环境"))
        val envCard = groupCard(this, ui)
        val versionName = runCatching {
            packageManager.getPackageInfo(packageName, 0).versionName.orEmpty()
        }.getOrDefault("")
        val versionCode = runCatching {
            @Suppress("DEPRECATION")
            packageManager.getPackageInfo(packageName, 0).versionCode.toString()
        }.getOrDefault("")
        envCard.addView(ListRow(this, ui, Glyph.SHIELD, "版本", subtitle = "${versionName.ifBlank { "——" }} (code $versionCode)"))
        envCard.addView(ListRow(this, ui, Glyph.USER, "包名", subtitle = packageName).let {
            it.setPadding(ui.dp(16), ui.dp(10), ui.dp(16), ui.dp(10)); it
        })
        envCard.addView(ListRow(this, ui, Glyph.PLAY, "播放内核", subtitle = "Media3 ${androidx.media3.common.MediaLibraryInfo.VERSION}"))
        envCard.addView(ListRow(this, ui, Glyph.CHECK, "脚本宿主", subtitle = "QuickJS（音流同款 LX 协议）"))
        envCard.addView(ListRow(this, ui, Glyph.SETTINGS, "系统", subtitle = "Android ${android.os.Build.VERSION.RELEASE} · ${android.os.Build.MODEL}"))
        content.addView(envCard, matchWrap())

        // —— 外观 ——
        content.addView(sectionTitle(this, ui, "外观"))
        val themeCard = groupCard(this, ui)
        val themeRow = ListRow(this, ui, Glyph.SETTINGS, "主题", subtitle = "当前：${themeStore.label()}")
        themeCard.addView(themeRow)
        val themePillsHost = column(this).apply {
            setPadding(ui.dp(16), 0, ui.dp(16), ui.dp(14))
        }
        val themePills = PillSegmented(this, ui, listOf("跟随系统", "浅色", "深色")) { index ->
            val mode = when (index) {
                1 -> ThemeStore.MODE_LIGHT
                2 -> ThemeStore.MODE_DARK
                else -> ThemeStore.MODE_SYSTEM
            }
            applyThemeChange(mode)
        }
        themePills.select(
            when (themeStore.mode()) {
                ThemeStore.MODE_LIGHT -> 1
                ThemeStore.MODE_DARK -> 2
                else -> 0
            },
            notify = false,
        )
        themePillsHost.addView(themePills, matchWrap())
        themeCard.addView(themePillsHost)
        content.addView(themeCard, matchWrap())
        content.addView(UiTokens.textView(this, ui,
            "切换后立即重绘；已加载的源、诊断记录与所选曲目会保留。", 13f, 18f, ui.textSub),
            matchWrapM(ui, top = 10))

        content.addView(UiTokens.textView(this, ui,
            "玻璃材质默认关闭；本工具只做真机验证，不上传任何解析源或凭据。",
            13f, 18f, ui.textSub),
            matchWrapM(ui, top = 12))

        // —— 数据与隐私 ——
        content.addView(sectionTitle(this, ui, "数据与隐私"))
        val dataCard = groupCard(this, ui)
        settingsTraceRow = ListRow(this, ui, Glyph.CHART, "诊断记录", subtitle = "0 条 · 仅内存")
        dataCard.addView(settingsTraceRow)
        settingsCookieRow = ListRow(this, ui, Glyph.USER, "Cookie 候选", subtitle = "仅匿名")
        dataCard.addView(settingsCookieRow.divider())
        dataCard.addView(settingsCookieRow)
        content.addView(dataCard, matchWrap())

        val dataActions = row(this)
        dataActions.addView(PillButton(this, ui, "清空诊断记录", "tonal", 36) {
            traceLines.clear()
            renderTrace()
            refreshSettingsFacts()
        }, weightRow(1f))
        dataActions.addView(PillButton(this, ui, "清除网页登录态", "danger", 36) {
            confirmClearCookies()
        }, weightRow(1f).apply { marginStart = ui.dp(8) })
        content.addView(dataActions, matchWrapM(ui, top = 12))

        content.addView(UiTokens.textView(this, ui,
            "诊断记录只存在当前进程内存，重启即清空；Cookie 只在内存与 WebView 会话中，不写入文件。",
            13f, 18f, ui.textSub),
            matchWrapM(ui, top = 12))
    }

    /** 设置页只读事实刷新：源、日志条数、Cookie 候选数。 */
    private fun refreshSettingsFacts() {
        if (!::settingsSourceRow.isInitialized) return
        val loaded = !loadedSourceText.isNullOrBlank()
        settingsSourceRow.titleView.text = if (loaded) loadedSourceLabel else "未加载解析源"
        settingsSourceDetail.setSubtitle(
            if (loaded) "${loadedSourceSha.take(32)}…  ${loadedSourceText!!.length} B"
            else "尚未加载"
        )
        if (::settingsClearSourceButton.isInitialized) {
            settingsClearSourceButton.isEnabled = loaded
            settingsClearSourceButton.alpha = if (loaded) 1f else 0.45f
        }
        if (::settingsTraceRow.isInitialized) {
            settingsTraceRow.setSubtitle(if (traceLines.isEmpty()) "0 条 · 仅内存" else "${traceLines.size} 条 · 仅内存")
        }
        if (::settingsCookieRow.isInitialized) {
            val available = selectedCandidates.count { it.value.isNotBlank() }
            settingsCookieRow.setSubtitle(if (available > 0) "$available 种候选 · 未选中" else "仅匿名")
        }
    }

    /** 清空已加载源：回到"未加载"状态，按钮与概览同步。 */
    private fun clearLoadedSource() {
        loadedSourceText = null
        loadedSourceLabel = ""
        loadedSourceSha = ""
        loadedSourceUrl = ""
        setSourceStatus("未加载", "plain")
        updateClaimButton()
        refreshSettingsFacts()
        Toast.makeText(this, "已清空已加载源", Toast.LENGTH_SHORT).show()
    }

    /** 登录面板：全屏二级页，打开时隐藏 Dock。 */
    private fun buildLoginPanel(host: android.widget.FrameLayout) {
        loginPanel = column(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(ui.pageBase)
            visibility = View.GONE
        }
        host.addView(loginPanel, android.widget.FrameLayout.LayoutParams(
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
        ))

        val toolbar = row(this).apply {
            gravity = android.view.Gravity.CENTER_VERTICAL
            minimumHeight = ui.dp(72)
            setPadding(ui.dp(16), ui.dp(12), ui.dp(16), ui.dp(12))
        }
        val closeButton = PillButton(this, ui, "关闭", "tonal", 34) { closeLogin() }
        closeButton.layoutParams = LinearLayout.LayoutParams(ui.dp(72), ui.dp(40))
        toolbar.addView(closeButton)
        loginToolbarTitle = UiTokens.textView(this, ui, "登录", 17f, 22f, ui.textMain, android.graphics.Typeface.BOLD).apply {
            gravity = android.view.Gravity.CENTER
        }
        toolbar.addView(loginToolbarTitle, weightRow(1f))
        val reloadButton = PillButton(this, ui, "重载", "tonal", 34) { loginWebView.reload() }
        reloadButton.layoutParams = LinearLayout.LayoutParams(ui.dp(72), ui.dp(40))
        toolbar.addView(reloadButton)
        loginPanel.addView(toolbar, matchWrap())

        loginDomain = UiTokens.textView(this, ui, "", 13f, 18f, ui.textSub).apply {
            gravity = android.view.Gravity.CENTER
        }
        loginPanel.addView(loginDomain, matchWrap().apply { topMargin = ui.dp(4) })

        loginPageStatus = UiTokens.textView(this, ui, "正在加载登录页…", 13f, 18f, ui.textSub).apply {
            gravity = android.view.Gravity.CENTER
        }
        loginPanel.addView(loginPageStatus, matchWrap().apply { topMargin = ui.dp(2) })

        qrImage = ImageView(this).apply {
            visibility = View.GONE
            contentDescription = "酷狗概念版登录二维码"
            setBackgroundColor(Color.WHITE)
        }
        loginPanel.addView(qrImage, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, ui.dp(260)).apply {
            topMargin = ui.dp(12)
        })

        loginWebView = WebView(this).apply {
            background = ui.rounded(ui.cardBase, 20)
        }
        loginPanel.addView(loginWebView, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f,
        ).apply { marginStart = ui.dp(16); marginEnd = ui.dp(16); topMargin = ui.dp(8); bottomMargin = ui.dp(8) })

        loginActionsBar = row(this).apply {
            setPadding(ui.dp(16), ui.dp(16), ui.dp(16), ui.dp(16))
            background = ui.roundedTop(ui.cardBase, 28)
        }
        loginActionsBar.addView(PillButton(this, ui, "返回验证页", "tonal", 38) { closeLogin() }, weightRow(1f))
        loginActionsBar.addView(PillButton(this, ui, "读取 Cookie", "primary", 42) { readCookies() }, weightRow(1f).apply { marginStart = ui.dp(8) })
        loginPanel.addView(loginActionsBar, matchWrap())
    }

    /** 高级参数：两列网格里的单格（标签常驻 + 输入框）。 */
    private fun advancedField(host: LinearLayout, targetRow: LinearLayout, label: String, hint: String, number: Boolean = false): EditText {
        val cell = column(this)
        cell.addView(UiTokens.textView(this, ui, label, 13f, 18f, ui.textSub))
        val input = PillInput(this, ui, hint, 44)
        if (number) input.field.inputType = android.text.InputType.TYPE_CLASS_NUMBER
        input.field.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 15f)
        cell.addView(input, matchWrap().apply { topMargin = ui.dp(4) })
        targetRow.addView(cell, weightRow(1f).apply {
            if (targetRow.childCount > 0) marginStart = ui.dp(8)
        })
        return input.field
    }

    private fun switchPage(index: Int) {
        currentPage = index
        verifyPage.visibility = if (index == 0) View.VISIBLE else View.GONE
        diagPage.visibility = if (index == 1) View.VISIBLE else View.GONE
        settingsPage.visibility = if (index == 2) View.VISIBLE else View.GONE
        if (index == 1) {
            updateDiagPlatformLabel()
            renderTrace()
        }
        if (index == 2) refreshSettingsFacts()
    }

    /**
     * 已加载源与当前平台不匹配时给出明确提示。
     * long: 不做静默自动替换——加载什么源由使用者决定；但不提示会造成"取址失败却不知为何"。
     */
    private fun checkSourceMatchesProvider() {
        if (!::sourceLine.isInitialized) return
        val loaded = !loadedSourceText.isNullOrBlank()
        val provider = currentProvider
        if (!loaded) {
            setSourceStatus("未加载", "plain")
            return
        }
        val mismatched = loadedSourceProviderId.isNotEmpty() && loadedSourceProviderId != provider.sourceId
        if (mismatched) {
            setSourceStatus("源不匹配：这是 ${sourceProviderTitle(loadedSourceProviderId)} 的源", "err")
        } else {
            setSourceStatus(loadedSourceUrl.ifBlank { loadedSourceLabel }, "ok")
        }
    }

    private fun sourceProviderTitle(sourceId: String): String =
        Providers.all.firstOrNull { it.sourceId == sourceId }?.title ?: sourceId

    /**
     * 平台切换：先把当前平台的状态存起来，再恢复目标平台自己的状态。
     *
     * long: 各平台内容互相独立——源、登录态候选、选中曲目、解析结果都不共享；
     * 切回来就是该平台上次的样子，不会把酷我的源带到网易云上。
     */
    private fun switchProvider(newIndex: Int) {
        // 1) 先存旧平台
        val previousId = savingProviderId
        if (previousId.isNotEmpty() && previousId != currentProvider.sourceId) {
            persistState(previousId)
        }
        savingProviderId = currentProvider.sourceId

        // 2) 按新平台重建依赖控件（不重置选择）
        refreshProviderControls()

        // 3) 再用该平台自己的状态覆盖选择/曲目/源
        restoreState(currentProvider.sourceId)

        // 4) 让界面反映恢复后的状态
        refreshCookieCandidates(currentProvider.sourceId)
        refreshSourceReadiness()
        checkSourceMatchesProvider()
        renderRestoredTrack()
        refreshSourceReadiness()
        updateDiagPlatformLabel()
    }

    /** 恢复该平台上次选中的曲目，并回填到高级参数字段。 */
    private fun renderRestoredTrack() {
        val track = selectedTrack
        renderSelectedTrack()
        if (track == null) {
            if (::searchStatus.isInitialized) searchStatus.text = "先搜索并选歌，或展开高级参数手动填写。"
            return
        }
        titleField.setText(track.name)
        singerField.setText(track.singer)
        durationField.setText(track.seconds.toString())
        songIdField.setText(track.info.optString("songmid"))
        hashField.setText(track.info.optString("hash"))
        albumIdField.setText(track.info.optString("albumId"))
        contentIdField.setText(track.info.optString("contentId"))
        copyrightIdField.setText(track.info.optString("copyrightId"))
        if (::searchStatus.isInitialized) searchStatus.text = "已选：$track"
    }

    /** 把当前界面上的内容写回指定平台的状态槽。 */
    private fun persistState(providerId: String) {
        val state = stateOf(providerId)
        state.cookieIndex = cookieIndex
        state.candidates = selectedCandidates
        state.sourceText = loadedSourceText
        state.sourceLabel = loadedSourceLabel
        state.sourceSha = loadedSourceSha
        state.sourceUrl = loadedSourceUrl
        state.track = selectedTrack
        state.qualityIndex = qualityIndex
        state.resolvedUrl = lastResolvedUrl
        state.searchKeyword = if (::keywordField.isInitialized) keywordField.text.toString() else ""
    }

    /** 从状态槽恢复界面；没有记录时给该平台一个干净初始态。 */
    private fun restoreState(providerId: String) {
        val state = stateOf(providerId)
        loadedSourceText = state.sourceText
        loadedSourceLabel = state.sourceLabel
        loadedSourceSha = state.sourceSha
        loadedSourceUrl = state.sourceUrl
        loadedSourceProviderId = if (state.sourceText != null) providerId else ""
        selectedTrack = state.track
        lastResolvedUrl = state.resolvedUrl
        selectedCandidates = state.candidates
            ?: providerCookies[providerId]
            ?: listOf(CookieCandidate("匿名（不带 Cookie）", "", ""))
        cookieIndex = state.cookieIndex.coerceIn(0, (selectedCandidates.size - 1).coerceAtLeast(0))
        if (::keywordField.isInitialized) keywordField.setText(state.searchKeyword)
    }

    /**
     * 已加载源与当前平台不匹配时给出明确提示。
     * long: 不做静默自动替换——加载什么源由使用者决定；但不提示会造成"取址失败却不知为何"。
     */
    /**
     * 解析源结果：只写一行。
     *
     * long: 未取到显示"未获取"，取到后显示脚本名；SHA-256、体积、镜像名等调试信息不再上屏，
     * 需要时看诊断页。
     */
    private fun setSourceStatus(message: String, tone: String) {
        if (!::sourceLine.isInitialized) return
        sourceLine.text = message
        sourceLine.setTextColor(
            when (tone) {
                "ok" -> ui.ok
                "err" -> ui.err
                "loading" -> ui.textSub
                else -> ui.textSub
            }
        )
        sourceLine.setOnLongClickListener {
            copyToClipboard(message, "已复制")
            true
        }
    }

    /**
     * 已加载源与当前平台不匹配时给出明确提示。
     * long: 不做静默自动替换——加载什么源由使用者决定；但不提示会造成"取址失败却不知为何"。
     */

    /** 诊断页标注当前平台，切平台时同步。 */
    private fun updateDiagPlatformLabel() {
        if (!::diagPlatformLine.isInitialized) return
        diagPlatformLine.text = "当前平台：${currentProvider.title}"
    }

    /** 诊断日志渲染：支持仅失败筛选与跟随末尾。 */
    private fun renderTrace() {
        if (!::diagContent.isInitialized) return
        diagContent.removeAllViews()
        val providerTitle = currentProvider.title
        val visible = when (diagFilterMode) {
            "failures" -> traceLines.filter { it.tone == "err" }
            "platform" -> traceLines.filter { it.platform.isEmpty() || it.platform == providerTitle }
            else -> traceLines
        }
        if (visible.isEmpty()) {
            val (title, message) = when (diagFilterMode) {
                "failures" -> "没有失败记录" to "当前筛选下没有失败的请求。"
                "platform" -> "$providerTitle 还没有记录" to "切换平台后产生的请求会显示在这里。"
                else -> "还没有请求记录" to "加载源并点一次取址，这里会显示每条请求与结果。"
            }
            diagContent.addView(emptyState(this, ui, Glyph.CHART, title, message, "回到验证页") {
                dock.select(0, notify = false)
                switchPage(0)
            })
            return
        }
        visible.forEach { trace ->
            // long: 平台筛选下不再重复平台名；"全部"模式给带平台的条目加前缀便于区分。
            val prefix = if (diagFilterMode == "all" && trace.platform.isNotEmpty() && trace.platform != providerTitle) {
                "[${trace.platform}] "
            } else ""
            diagContent.addView(logRow(this, ui, "• $prefix${trace.message}", trace.tone), matchWrap())
        }
        if (diagFollowTail) {
            diagScroll.post { diagScroll.fullScroll(View.FOCUS_DOWN) }
        }
    }

    private fun copyAllTrace() {
        val text = traceLines.joinToString("\n") { "• ${it.message}" }
        if (text.isBlank()) {
            Toast.makeText(this, "还没有可复制的记录", Toast.LENGTH_SHORT).show()
            return
        }
        copyToClipboard(text, "已复制全部诊断记录")
    }

    private fun copyResolvedUrl() {
        val url = lastResolvedUrl
        if (url.isNullOrBlank()) {
            Toast.makeText(this, "还没有解析结果", Toast.LENGTH_SHORT).show()
            return
        }
        copyToClipboard(url, "已复制播放地址")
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
                        syncPlaybackControls()
                    }

                    override fun onIsPlayingChanged(isPlaying: Boolean) {
                        syncPlaybackControls()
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
        if (::urlCard.isInitialized) urlCard.visibility = View.GONE
        if (::actionErrorView.isInitialized) actionErrorView.visibility = View.GONE
        if (::pillProgress.isInitialized) {
            pillProgress.setIndeterminate(false)
            pillProgress.setProgress(0f)
        }
        if (::progressTime.isInitialized) progressTime.text = "0:00 / 0:00"
        if (::trackResultHost.isInitialized) trackResultHost.removeAllViews()
        qualityOptions = provider.qualities
        qualityIndex = 0
        qualityPills.setOptions(qualityOptions)
        songIdField.hint = provider.idLabel
        setFieldVisible(hashField, provider.sourceId == "kg")
        setFieldVisible(albumIdField, provider.sourceId == "kg")
        setFieldVisible(contentIdField, provider.sourceId == "mg")
        setFieldVisible(copyrightIdField, provider.sourceId == "mg")
        selectedTrack = null
        listOf(titleField, singerField, durationField, songIdField, hashField, albumIdField, contentIdField, copyrightIdField).forEach { it.setText("") }

        lastResolvedUrl = null
        resolvedUrlView.text = "尚未解析 URL"
        refreshCookieCandidates(provider.sourceId)
    }

    /**
     * 重建 Cookie 候选。
     *
     * long: 默认保留当前选择——平台切换、重读 Cookie 都不该把用户选好的候选退回匿名
     * （"切回来变匿名"就是这个原因）。只有明确需要回到匿名时才传 resetSelection=true。
     */
    private fun refreshCookieCandidates(sourceId: String, resetSelection: Boolean = false) {
        selectedCandidates = providerCookies[sourceId] ?: listOf(CookieCandidate("匿名（不带 Cookie）", "", ""))
        if (resetSelection) cookieIndex = 0
        cookieIndex = cookieIndex.coerceIn(0, (selectedCandidates.size - 1).coerceAtLeast(0))

        // 候选按钮组：匿名 + 各域，横向可滚动
        if (::cookiePillHost.isInitialized) {
            cookiePillHost.removeAllViews()
            cookiePills = PillScroller(this, ui, selectedCandidates.map { shortenCookieLabel(it.label) }) { index ->
                cookieIndex = index
                markCookieSelection()
                updateCopyButtons()
                updateClaimButton()
            }
            cookiePills.select(cookieIndex, notify = false)
            cookiePillHost.addView(cookiePills, matchWrap())
        }
        markCookieSelection()
        updateCopyButtons()
        refreshSettingsFacts()
    }

    // long: 是否需要账号由源自己判定（有的源从配置项取 uid，不依赖 Cookie），
    // 因此这里只要求已加载解析源；缺凭据时由源返回明确错误，不用界面猜。
    /**
     * 源就绪联动：没加载解析源时，搜索与取址都不该可用。
     *
     * long: 之前只有取址会在点击后抛错，搜索仍会照常发网络请求；
     * 这里把"没源"变成一个明确的界面状态：输入框、搜索、取址一并置灰并给出原因。
     */
    /**
     * 是否已经指定了要验证的曲目。
     *
     * long: 手动填写高级参数也算——只要能定位到具体曲目（有 ID/hash/contentId）就允许取址；
     * 只有歌名没有 ID 时不算，因为多数平台按 ID 取址，纯标题会必然失败。
     */
    private fun hasTargetTrack(): Boolean {
        if (selectedTrack != null) return true
        if (!::songIdField.isInitialized) return false
        val byId = songIdField.text.toString().isNotBlank()
        val byHash = ::hashField.isInitialized && hashField.text.toString().isNotBlank()
        val byContent = ::contentIdField.isInitialized && contentIdField.text.toString().isNotBlank()
        return byId || byHash || byContent
    }

    /**
     * 就绪态联动：源已加载 + 已指定曲目，才能搜索/取址。
     *
     * long: 三个平台用同一套判断，避免"酷狗能点、酷我没选歌也能点"这类不一致。
     */
    private fun refreshSourceReadiness() {
        val sourceReady = !loadedSourceText.isNullOrBlank()
        val trackReady = sourceReady && hasTargetTrack()
        if (::searchInputRef.isInitialized) {
            searchInputRef.field.isEnabled = sourceReady
            searchInputRef.field.alpha = if (sourceReady) 1f else 0.5f
        }
        if (::searchButton.isInitialized) {
            searchButton.isEnabled = sourceReady && !busy
            searchButton.alpha = if (searchButton.isEnabled) 1f else 0.45f
        }
        if (::primaryActionButton.isInitialized) {
            primaryActionButton.isEnabled = trackReady && !busy
            primaryActionButton.alpha = if (primaryActionButton.isEnabled) 1f else 0.45f
        }
        if (::searchStatus.isInitialized) {
            searchStatus.text = when {
                !sourceReady -> "请先在上方加载解析源，之后才能搜索与取址。"
                selectedTrack == null && !hasTargetTrack() -> "请先搜索并选歌，或展开高级参数填写曲目 ID。"
                else -> "已选：${selectedTrack?.toString() ?: "高级参数"}"
            }
        }
        if (::claimButton.isInitialized) {
            claimButton.isEnabled = sourceReady && !busy
            claimButton.alpha = if (claimButton.isEnabled) 1f else 0.45f
        }
    }

    private fun updateClaimButton() {
        // long: 界面尚未构建完（如启动阶段）时静默跳过，避免 lateinit 崩溃。
        if (!::claimButton.isInitialized) return
        claimButton.isEnabled = !busy && !loadedSourceText.isNullOrBlank()
        claimButton.alpha = if (claimButton.isEnabled) 1f else 0.45f
    }

    private fun updateCopyButtons() {
        if (!::copyConfigButton.isInitialized) return
        val selected = selectedCookieValue
        val canCopy = !busy && selected.isNotBlank()
        // long: 复制目标由当前平台决定，只显示一个按钮，不再并列两个无关入口。
        copyConfigButton.text = "复制"
        copyConfigButton.isEnabled = canCopy
        copyConfigButton.alpha = if (canCopy) 1f else 0.45f
    }

    /**
     * 选中态由 PillScroller 自己渲染。
     *
     * long: 这一块刻意不再追加说明文案——只留按钮与候选，状态看选中项即可。
     */
    private fun markCookieSelection() {
        updateCopyButtons()
    }

    /** 候选变化后重建按钮组。 */
    private fun refreshCookiePills() {
        if (!::cookiePillHost.isInitialized) return
        cookiePillHost.removeAllViews()
        val labels = selectedCandidates.map { shortenCookieLabel(it.label) }
        cookiePills = PillScroller(this, ui, labels) { index ->
            cookieIndex = index
            markCookieSelection()
            updateCopyButtons()
            updateClaimButton()
            }
        cookiePills.select(cookieIndex.coerceIn(0, (selectedCandidates.size - 1).coerceAtLeast(0)), notify = false)
        cookiePillHost.addView(cookiePills, matchWrap())
        markCookieSelection()
    }

    /** 候选标签过长时截断括号内容，保证按钮组不撑爆一行。 */
    private fun shortenCookieLabel(label: String): String = when {
        label.length <= 14 -> label
        label.contains("（") -> label.substringBefore("（") + "（" + label.substringAfter("（").take(3) + "）"
        else -> label.take(13) + "…"
    }

    private fun copySourceConfig(kugou: Boolean) {
        if (busy) return
        val provider = currentProvider
        val selected = selectedCookieValue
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
        // long: 二级全屏页隐藏 Dock，避免底部导航抢占 WebView 的手势与空间。
        pageHost.visibility = View.GONE
        dockSlot.visibility = View.GONE
        loginToolbarTitle.text = "登录 ${provider.title}"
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
        pageHost.visibility = View.VISIBLE
        dockSlot.visibility = View.VISIBLE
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
        // long: 刚读完 Cookie 就自动选中第一个非匿名候选——用户点「登录并读取」的意图
        // 就是要用登录态；停在匿名会让取址继续 status=2 却看不出原因。
        val firstReal = candidates.indexOfFirst { it.value.isNotBlank() }
        if (firstReal > 0) {
            cookieIndex = firstReal
            refreshCookieCandidates(provider.sourceId)
        }
        if (candidates.count { it.value.isNotBlank() } == 0) {
            setAuthStatus("当前登录页在目标 API 域没有可读 Cookie；可切换到网页登录域候选或继续测匿名。")
        } else {
            setAuthStatus("读取到 ${candidates.count { it.value.isNotBlank() }} 种 Cookie 候选；值只在内存中，不显示、不落盘。")
        }
        // long: 结果提示只走登录面板的状态行与 Toast，不再写验证页（那里已无文案区）。
        if (loginPanel.visibility == View.VISIBLE && ::loginPageStatus.isInitialized) {
            Toast.makeText(this, loginPageStatus.text, Toast.LENGTH_LONG).show()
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
        val selectedCookie = selectedCookieValue
        val quality = currentQuality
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
                traceLines.clear()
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
                urlCard.visibility = View.VISIBLE
                resolvedUrlView.text = safeUrl(url)
                actionErrorView.visibility = View.GONE
                appendTrace("播放 URL 已返回：${safeUrl(url)}")
                startPlayback(url)
            } catch (error: Throwable) {
                if (error is CancellationException && error !is kotlinx.coroutines.TimeoutCancellationException) throw error
                val reason = safeMessage(error.message)
                appendTrace("${provider.title} 验证失败：$reason")
                urlCard.visibility = View.GONE
                playbackStatus.text = "解析失败"
                // long: 错误就地显示在操作区下方，保留输入与已选曲目；不再用 Toast 一闪而过。
                actionErrorView.text = "取址失败：$reason"
                actionErrorView.visibility = View.VISIBLE
            } finally {
                activeRequestId?.let(requestWaiters::remove)
                setBusy(false)
            }
        }
    }

    // ---- 解析源加载（URL / 文件 / 仓库最新）----
    private val repoRaw = "https://raw.githubusercontent.com/lonnnnnng/yinliu-sources/main/sources/"
    // long: raw.githubusercontent 在国内经常 reset/超时；默认走 gh-proxy 加速，
    // 失败再依次回退 jsDelivr 与官方直连，避免"点了没反应只能反复重试"。
    private val repoMirrors: List<Pair<String, String>> = listOf(
        "gh-proxy" to "https://gh-proxy.com/",
        "jsDelivr" to "https://cdn.jsdelivr.net/gh/lonnnnnng/yinliu-sources@main/sources/",
        "官方直连" to repoRaw,
    )

    /** 把文件名拼成指定镜像的可下载地址。 */
    private fun mirrorUrl(mirrorPrefix: String, file: String): String =
        if (mirrorPrefix.contains("jsdelivr")) mirrorPrefix + file else mirrorPrefix + repoRaw + file
    private val defaultRepoFiles = mapOf("wy" to "netease.js", "kg" to "kugou-concept.js",
        "kw" to "kuwo.js", "tx" to "qqmusic.js", "mg" to "migu.js")

    // long: 一键取仓库最新源：直接拼接当前平台的 raw 地址，避免手输。
    private fun loadLatestFromRepo() {
        val file = defaultRepoFiles[currentProvider.sourceId]
        if (file == null) {
            setSourceStatus("该平台暂无仓库源", "err")
            return
        }
        lifecycleScope.launch {
            val failures = mutableListOf<String>()
            for ((name, prefix) in repoMirrors) {
                val url = mirrorUrl(prefix, file)
                try {
                    setSourceStatus("获取中…", "loading")
                    val text = withContext(Dispatchers.IO) { downloadSource(url) }
                    loadSourceText(text, file, url)
                    return@launch
                } catch (error: Throwable) {
                    if (error is CancellationException) throw error
                    val reason = safeMessage(error.message)
                    failures += "$name: $reason"
                    appendTrace("$name 拉取失败：$reason，尝试下一条线路")
                }
            }
            setSourceStatus("获取失败", "err")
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

    private fun loadSourceText(text: String, label: String, sourceUrl: String = "") {
        lifecycleScope.launch {
            try {
                loadedSourceText = text
                loadedSourceLabel = label
                loadedSourceSha = sha256(text)
                loadedSourceUrl = sourceUrl
                loadedSourceProviderId = currentProvider.sourceId
                setSourceStatus(loadedSourceUrl.ifBlank { label }, "ok")
                refreshSourceReadiness()
                        refreshSettingsFacts()
                appendTrace("解析源已加载：$label（SHA-256 ${loadedSourceSha.take(16)}）")
                // long: 领取按钮的可用性取决于"是否已加载源"，加载成功后要立即刷新。
                updateClaimButton()
            } catch (error: Throwable) {
                if (error is CancellationException) throw error
                setSourceStatus("加载失败：${safeMessage(error.message)}", "err")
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
        val selectedCookie = selectedCookieValue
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
        if (loadedSourceText.isNullOrBlank()) {
            error("尚未加载解析源；请先点「获取仓库最新源」加载 ${currentProvider.title} 的源")
        }
    }

    private suspend fun loadScript(provider: Provider): JSONObject {
        ensureSourceLoaded(provider)
        initWaiter = CompletableDeferred()
        scriptError = null
        runnerWebView.evaluateJavascript("window.__lx_reset__();", null)
        // long: 把已加载的脚本文本注入 runner 执行；label 只用于 sourceURL 与诊断，不含凭据。
        val text = JSONObject.quote(loadedSourceText!!)
        val label = JSONObject.quote(loadedSourceLabel)
        // long: 注入的 Promise 要接住 reject —— 脚本抛错时以前只会表现为"15 秒超时"，
        // 看不出真实原因；这里把错误原因转到 scriptError，再原样抛给界面。
        runnerWebView.evaluateJavascript(
            "window.__lx_load_source__($text,$label)" +
                ".catch(function(e){window.NativeBridge.scriptError(String(e && e.message || e));});",
            null,
        )
        return try {
            withTimeout(15_000) { initWaiter!!.await() }
        } catch (error: kotlinx.coroutines.TimeoutCancellationException) {
            val detail = scriptError
            throw IllegalStateException(
                if (detail != null) "脚本执行失败：$detail（未发出 inited）"
                else "脚本 15 秒内没有发出 inited；可能是脚本在初始化阶段卡住或抛错",
            )
        } finally {
            initWaiter = null
        }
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
        // 新地址进来先清空进度与控制态，避免沿用上一条的残留
        if (::pillProgress.isInitialized) pillProgress.setProgress(0f)
        if (::progressTime.isInitialized) progressTime.text = "0:00 / 0:00"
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

    /** 暂停 / 继续；按钮文案与可用性跟随播放器真实状态。 */
    private fun togglePlayPause() {
        val instance = player ?: return
        if (instance.playbackState == Player.STATE_IDLE) {
            Toast.makeText(this, "还没有开始播放", Toast.LENGTH_SHORT).show()
            return
        }
        if (instance.isPlaying) {
            instance.pause()
        } else {
            instance.play()
        }
        syncPlaybackControls()
    }

    /** 回到开头并继续播放；未加载媒体时提示而不是静默失败。 */
    private fun restartPlayback() {
        val instance = player ?: return
        if (instance.mediaItemCount == 0) {
            Toast.makeText(this, "还没有解析出可播放地址", Toast.LENGTH_SHORT).show()
            return
        }
        instance.seekTo(0)
        instance.play()
        if (::pillProgress.isInitialized) pillProgress.setProgress(0f)
        if (::progressTime.isInitialized) progressTime.text = "0:00 / " + clockOf(instance.duration.coerceAtLeast(0))
        syncPlaybackControls()
    }

    /** 按钮文案/可用性同步；两枚控制按钮在没有媒体时置灰。 */
    private fun syncPlaybackControls() {
        val instance = player
        val hasMedia = instance != null && instance.mediaItemCount > 0
        val playing = instance?.isPlaying == true
        if (::playPauseIconRef.isInitialized) {
            playPauseIconRef.setGlyph(if (playing) Glyph.PAUSE else Glyph.PLAY)
            playPauseIconRef.isEnabled = hasMedia
        }
        if (::replayIconRef.isInitialized) {
            replayIconRef.isEnabled = hasMedia
        }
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
                    // long: 进度只由 pillProgress 承载；访问它前必须查初始化，
                    // 否则界面重建期间定时器仍可能在跑（曾因此崩溃）。
                    if (::pillProgress.isInitialized) {
                        if (duration > 0) {
                            pillProgress.setProgress((position / 1000f) / duration)
                        } else {
                            // 只有还在缓冲时才用不确定进度；其它情况保持静止，避免持续重绘。
                            pillProgress.setIndeterminate(instance.playbackState == Player.STATE_BUFFERING)
                        }
                    }
                    if (::progressTime.isInitialized) {
                        progressTime.text = clockOf(position) + " / " + clockOf(duration * 1000L)
                    }
                    if (::playbackStatus.isInitialized) {
                        playbackStatus.text = "正在播放 ${position / 1000}s / ${duration}s" +
                            if (short) " · 时长不足，疑似试听" else " · 完整曲需播至结尾验收"
                    }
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
            providerTabs.isEnabled = !busy
            qualityPills.isEnabled = !busy
            if (::cookiePillHost.isInitialized) cookiePillHost.isEnabled = !busy
            actionButtons.forEach { it.isEnabled = !busy }
            if (::actionErrorView.isInitialized && busy) {
                actionErrorView.visibility = View.GONE
            }
            updateCopyButtons()
            updateClaimButton()
            refreshSourceReadiness()
        }
    }

    private fun setAuthStatus(text: String) {
        if (::loginPageStatus.isInitialized) loginPageStatus.text = text
    }

    private fun searchTracks() {
        if (busy) return
        // long: 兜底校验——按钮虽已置灰，键盘回车等入口仍可能触发。
        if (loadedSourceText.isNullOrBlank()) {
            searchStatus.text = "请先加载解析源，再搜索曲目。"
            return
        }
        val provider = currentProvider
        val query = keywordField.text.toString().trim()
        val cookie = selectedCookieValue
        (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(keywordField.windowToken, 0)
        lifecycleScope.launch {
            setBusy(true)
            searchStatus.text = "正在${provider.title}搜索…"
            try {
                val tracks = withContext(Dispatchers.IO) { TrackSearch(::appendTrace).search(provider, query, cookie) }
                if (tracks.isEmpty()) {
                    searchStatus.text = "没有匹配到歌曲，换个关键词或手动填高级参数。"
                } else {
                    searchStatus.text = "找到 ${tracks.size} 首，请在弹框中选择。"
                    showTrackPicker(tracks)
                }
            } catch (error: Throwable) {
                if (error is CancellationException) throw error
                searchStatus.text = "搜索失败：${safeMessage(error.message)}"
                appendTrace("${provider.title}搜索失败：${safeMessage(error.message)}")
            } finally { setBusy(false) }
        }
    }

    /** 曲目区渲染：有搜索结果就列行，选中后就显示已选卡。 */
    /**
     * 只渲染"已选曲目卡"。搜索结果不再追加到页面，改用弹框选择。
     */
    private fun renderSelectedTrack() {
        if (!::trackResultHost.isInitialized) return
        trackResultHost.removeAllViews()
        val chosen = selectedTrack ?: return
        val card = column(this).apply {
            background = ui.rounded(ui.blockBase, 20)
            setPadding(ui.dp(12), ui.dp(12), ui.dp(12), ui.dp(12))
        }
        val topRow = row(this).apply { gravity = android.view.Gravity.CENTER_VERTICAL }
        topRow.addView(UiTokens.textView(this, ui, chosen.name, 17f, 22f, ui.textMain, android.graphics.Typeface.BOLD), weightRow(1f))
        val actionColumn = column(this).apply { gravity = android.view.Gravity.CENTER_HORIZONTAL }
        actionColumn.addView(UiTokens.textView(this, ui, "更换", 13f, 18f, ui.accentText).apply {
            gravity = android.view.Gravity.CENTER
            background = ui.pill(ui.accentBg)
            setPadding(ui.dp(12), ui.dp(6), ui.dp(12), ui.dp(6))
            isClickable = true
            setOnClickListener {
                selectedTrack = null
                renderSelectedTrack()
                searchStatus.text = "已清空所选曲目。"
                refreshSourceReadiness()
            }
        }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, ui.dp(30)))
        // long: 原来的高级参数编辑区改由这里查看，只读弹框，避免误改影响取址。
        actionColumn.addView(UiTokens.textView(this, ui, "更多信息", 12f, 16f, ui.textSub).apply {
            gravity = android.view.Gravity.CENTER
            setPadding(ui.dp(8), ui.dp(8), ui.dp(8), 0)
            isClickable = true
            setOnClickListener { showTrackInfoDialog(chosen) }
        }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, ui.dp(30)))
        topRow.addView(actionColumn)
        card.addView(topRow, matchWrap())
        card.addView(UiTokens.textView(this, ui,
            "${chosen.singer} · ${chosen.seconds / 60}:${(chosen.seconds % 60).toString().padStart(2, '0')}",
            15f, 20f, ui.textSub), matchWrap().apply { topMargin = ui.dp(2) })
        trackResultHost.addView(card, matchWrap())
    }

    /**
     * 「更多信息」只读弹框：展示当前曲目用于取址的全部字段。
     *
     * long: 字段来自搜索结果的自动回填，只读展示避免误改；需要复制时支持长按。
     */
    private fun showTrackInfoDialog(track: TestTrack) {
        val fields = listOf(
            "歌曲名" to track.name,
            "歌手" to track.singer,
            "完整时长" to "${track.seconds} 秒",
            "平台 ID / songmid" to songIdField.text.toString(),
            "酷狗 hash" to hashField.text.toString(),
            "专辑 ID" to albumIdField.text.toString(),
            "咪咕 contentId" to contentIdField.text.toString(),
            "咪咕 copyrightId" to copyrightIdField.text.toString(),
        ).filter { it.second.isNotBlank() }

        val dialog = android.app.Dialog(this)
        val container = column(this).apply {
            background = ui.rounded(ui.cardBase, 24)
            setPadding(ui.dp(4), ui.dp(4), ui.dp(4), ui.dp(8))
        }

        val titleRow = row(this).apply {
            gravity = android.view.Gravity.CENTER_VERTICAL
            setPadding(ui.dp(16), ui.dp(12), ui.dp(8), ui.dp(8))
        }
        titleRow.addView(UiTokens.textView(this, ui, "曲目信息", 17f, 22f, ui.textMain, android.graphics.Typeface.BOLD), weightRow(1f))
        titleRow.addView(android.widget.FrameLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(ui.dp(40), ui.dp(40))
            addView(glyphView(this@MainActivity, ui, Glyph.CLOSE, 20, ui.textSub).apply {
                layoutParams = android.widget.FrameLayout.LayoutParams(ui.dp(20), ui.dp(20)).apply {
                    gravity = android.view.Gravity.CENTER
                }
            })
            isClickable = true
            setOnClickListener { dialog.dismiss() }
        })
        container.addView(titleRow, matchWrap())

        val scroll = ScrollView(this)
        val list = column(this).apply { setPadding(ui.dp(16), 0, ui.dp(16), ui.dp(8)) }
        val group = groupCard(this, ui)
        fields.forEachIndexed { index, (label, value) ->
            val item = column(this).apply {
                setPadding(ui.dp(14), ui.dp(10), ui.dp(14), ui.dp(10))
                setOnLongClickListener {
                    copyToClipboard(value, "已复制 $label")
                    true
                }
            }
            item.addView(UiTokens.textView(this, ui, label, 12f, 16f, ui.textSub))
            item.addView(UiTokens.textView(this, ui, value, 15f, 20f, ui.textMain, mono = true)
                .margin(ui, top = 2))
            group.addView(item)
            if (index < fields.lastIndex) {
                group.addView(View(this).apply { setBackgroundColor(ui.divider) },
                    LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, ui.dpf(0.6f).toInt().coerceAtLeast(1))
                        .apply { marginStart = ui.dp(14); marginEnd = ui.dp(14) })
            }
        }
        list.addView(group, matchWrap())
        scroll.addView(list)
        container.addView(scroll, matchWrap())

        dialog.setContentView(container)
        dialog.window?.let { window ->
            window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(android.graphics.Color.TRANSPARENT))
            val metrics = resources.displayMetrics
            window.setLayout((metrics.widthPixels * 0.88f).toInt(), LinearLayout.LayoutParams.WRAP_CONTENT)
        }
        dialog.show()
    }

    /**
     * 搜索结果用弹框呈现。
     *
     * long: 列表长时不再把页面撑高、也不与下方音质/播放区抢空间；
     * 弹框沿用同一套令牌（圆角 24、卡片底、列表行 56），选中即关闭。
     */
    private fun showTrackPicker(tracks: List<TestTrack>) {
        if (tracks.isEmpty()) return
        val dialog = android.app.Dialog(this)
        val container = column(this).apply {
            background = ui.rounded(ui.cardBase, 24)
            setPadding(ui.dp(4), ui.dp(4), ui.dp(4), ui.dp(12))
        }

        // 标题栏
        val titleRow = row(this).apply {
            gravity = android.view.Gravity.CENTER_VERTICAL
            setPadding(ui.dp(16), ui.dp(12), ui.dp(8), ui.dp(8))
        }
        titleRow.addView(UiTokens.textView(this, ui, "选择曲目 · ${currentProvider.title}", 17f, 22f, ui.textMain, android.graphics.Typeface.BOLD), weightRow(1f))
        titleRow.addView(android.widget.FrameLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(ui.dp(40), ui.dp(40))
            addView(glyphView(this@MainActivity, ui, Glyph.CLOSE, 20, ui.textSub).apply {
                layoutParams = android.widget.FrameLayout.LayoutParams(ui.dp(20), ui.dp(20)).apply {
                    gravity = android.view.Gravity.CENTER
                }
            })
            isClickable = true
            setOnClickListener { dialog.dismiss() }
        })
        container.addView(titleRow, matchWrap())

        container.addView(UiTokens.textView(this, ui, "共 ${tracks.size} 首，点选其一", 13f, 18f, ui.textSub)
            .apply { setPadding(ui.dp(16), 0, ui.dp(16), ui.dp(8)) }, matchWrap())

        // 列表（独立滚动）
        val scroll = ScrollView(this)
        val list = column(this).apply { setPadding(ui.dp(8), 0, ui.dp(8), 0) }
        val group = groupCard(this, ui)
        tracks.forEachIndexed { index, track ->
            val rowView = ListRow(this, ui, Glyph.PLAY, track.name,
                "${track.singer} · ${track.seconds / 60}:${(track.seconds % 60).toString().padStart(2, '0')}") {
                chooseTrack(track)
                dialog.dismiss()
            }
            group.addView(rowView)
            if (index < tracks.lastIndex) group.addView(rowView.divider())
        }
        list.addView(group, matchWrap())
        scroll.addView(list)
        container.addView(scroll, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f,
        ).apply { topMargin = ui.dp(2) })

        dialog.setContentView(container)
        dialog.window?.let { window ->
            window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(android.graphics.Color.TRANSPARENT))
            val metrics = resources.displayMetrics
            window.setLayout(
                (metrics.widthPixels * 0.92f).toInt(),
                (metrics.heightPixels * 0.62f).toInt(),
            )
        }
        dialog.show()
    }

    private fun chooseTrack(track: TestTrack) {
        selectedTrack = track
        searchStatus.text = "已选：$track"
        renderSelectedTrack()
        refreshSourceReadiness()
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

    // long: 诊断记录进内存列表，由诊断页按筛选条件渲染；不再往隐藏 TextView 里拼字符串。
    private fun appendTrace(message: String) {
        val tone = when {
            message.contains("失败") || message.contains("错误") || message.contains("被拒") -> "err"
            message.contains("成功") || message.contains("已就绪") || message.contains("HTTP 200") -> "ok"
            else -> "plain"
        }
        // long: 同时写 logcat，便于在界面无法稳定 dump 时仍能取到诊断。
        android.util.Log.i("MusicVerifier", "[${currentProvider.shortTitle}] ${message.take(400)}")
        runOnUiThread {
            traceLines += TraceLine(message.take(512), tone, currentProvider.title)
            if (traceLines.size > 300) traceLines.removeAt(0)
            if (::diagContent.isInitialized && currentPage == 1) renderTrace()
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

    // long: 旧界面的字段构造器；新界面用 advancedField()，这里保留供未迁移的调用点复用。
    private fun field(parent: LinearLayout, title: String, hint: String, number: Boolean = false): EditText {
        val titleLabel = UiTokens.textView(this, ui, title, 13f, 18f, ui.textSub)
        parent.addView(titleLabel)
        val input = PillInput(this, ui, hint, 44)
        if (number) input.field.inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
        input.field.textSize = 15f
        fieldLabels[input.field] = titleLabel
        parent.addView(input, matchWrap().apply { topMargin = ui.dp(4) })
        return input.field
    }

    private fun setFieldVisible(field: EditText, visible: Boolean) {
        val visibility = if (visible) View.VISIBLE else View.GONE
        field.visibility = visibility
        fieldLabels[field]?.visibility = visibility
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

    /** 一条诊断记录：tone 决定左侧标记颜色，'plain' 表示无标记。 */
    data class TraceLine(val message: String, val tone: String = "plain", val platform: String = "")

    private fun copyToClipboard(text: String, toast: String) {
        val manager = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        manager.setPrimaryClip(ClipData.newPlainText("music-source-verifier", text))
        Toast.makeText(this, toast, Toast.LENGTH_SHORT).show()
    }
}

