package com.lonng.musicverify

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.max

/**
 * FlClash 风格的组合控件。全部用 View 体系实现，不引入 Compose 依赖。
 *
 * long: 这里只做外观与状态呈现；业务状态由 MainActivity 持有并回灌，控件不自行推断业务。
 */

/** 页标题行：24/30 w600；副标题为空时不占位。 */
fun headerBlock(context: Context, t: UiTokens, title: String, subtitle: String = ""): LinearLayout =
    column(context).apply {
        addView(UiTokens.textView(context, t, title, 24f, 30f, t.textMain, Typeface.BOLD))
        if (subtitle.isNotBlank()) {
            addView(UiTokens.textView(context, t, subtitle, 13f, 18f, t.textSub).margin(t, top = 2))
        }
    }

/** 分区标题：15/20 w600，上 20 下 8；首块可传 top=0。 */
fun sectionTitle(context: Context, t: UiTokens, text: String, top: Int = 20): TextView =
    UiTokens.textView(context, t, text, 15f, 20f, t.textMain, Typeface.BOLD).margin(t, top = top, bottom = 8)

/** 分组列表外框：外角 24，行间分隔线从 16 缩进。 */
fun groupCard(context: Context, t: UiTokens, radiusDp: Int = 24): LinearLayout =
    column(context).apply {
        background = t.rounded(t.cardBase, radiusDp)
        clipToOutline = false
    }

/** 组内行：最小高 56，leading + 标题/副文 + trailing。 */
class ListRow(
    context: Context,
    val t: UiTokens,
    leadingGlyph: String? = null,
    title: String = "",
    subtitle: String = "",
    private val onClick: (() -> Unit)? = null,
) : LinearLayout(context) {
    val titleView: TextView
    val subtitleView: TextView
    private val leadingSlot = android.widget.FrameLayout(context)
    private val trailingSlot = LinearLayout(context).apply {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
    }

    init {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        minimumHeight = t.dp(56)
        setPadding(t.dp(16), t.dp(10), t.dp(16), t.dp(10))
        isClickable = onClick != null
        isFocusable = onClick != null
        if (onClick != null) setOnClickListener { onClick() }

        leadingSlot.apply {
            layoutParams = LinearLayout.LayoutParams(t.dp(24), t.dp(24))
            if (leadingGlyph != null) addView(glyphView(context, t, leadingGlyph, 20, t.textSub))
        }
        addView(leadingSlot)

        val textColumn = column(context)
        titleView = UiTokens.textView(context, t, title, 17f, 22f, t.textMain)
        subtitleView = UiTokens.textView(context, t, subtitle, 13f, 18f, t.textSub).apply {
            visibility = if (subtitle.isEmpty()) View.GONE else View.VISIBLE
        }
        textColumn.addView(titleView)
        textColumn.addView(subtitleView)
        addView(textColumn, weightRow(1f).apply { marginStart = t.dp(16) })

        addView(trailingSlot)
    }

    fun attachTrailing(view: View) {
        trailingSlot.removeAllViews()
        trailingSlot.addView(view)
    }

    fun setSubtitle(text: String) {
        subtitleView.text = text
        subtitleView.visibility = if (text.isEmpty()) View.GONE else View.VISIBLE
    }

    fun setLeading(glyph: String) {
        leadingSlot.removeAllViews()
        leadingSlot.addView(glyphView(context, t, glyph, 20, t.textSub))
    }

    fun setEnabledRow(enabled: Boolean) {
        alpha = if (enabled) 1f else 0.45f
        isClickable = enabled && onClick != null
    }

    /** 组内分隔线：从正文起点缩进到右 0。 */
    fun divider(): View = View(context).apply {
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, t.dpf(0.6f).toInt().coerceAtLeast(1))
        setBackgroundColor(t.divider)
        setPadding(t.dp(56), 0, 0, 0)
        (layoutParams as LinearLayout.LayoutParams).marginStart = t.dp(56)
    }
}

/** 胶囊按钮。variants: primary / tonal / danger / plain。 */
class PillButton(
    context: Context,
    val t: UiTokens,
    label: String,
    variant: String = "primary",
    heightDp: Int = 48,
    private val onClick: () -> Unit,
) : TextView(context) {
    private val baseLabel = label
    private val variantName = variant
    private val heightPx = t.dp(heightDp)

    init {
        text = label
        gravity = Gravity.CENTER
        // long: 字号跟随高度分档，避免 36 高的次级按钮仍用 17sp 显得笨重。
        val sizeSp = when {
            heightDp >= 44 -> 15f
            heightDp >= 36 -> 14f
            else -> 13f
        }
        setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, sizeSp)
        setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        isClickable = true
        isFocusable = true
        minimumHeight = heightPx
        minHeight = heightPx
        setPadding(t.dp(if (heightDp >= 44) 20 else 14), 0, t.dp(if (heightDp >= 44) 20 else 14), 0)
        applyVariant()
        setOnClickListener { if (isEnabled) onClick() }
    }

    private fun applyVariant() {
        when (variantName) {
            "primary" -> {
                background = t.pill(t.accent)
                setTextColor(t.onAccent)
            }
            "tonal" -> {
                background = t.pill(t.blockBase)
                setTextColor(t.accentText)
            }
            "danger" -> {
                background = t.rounded(Color.TRANSPARENT, 24, 1, (t.err and 0x00FFFFFF) or (0x33 shl 24))
                setTextColor(t.err)
                setPadding(t.dp(12), 0, t.dp(12), 0)
                gravity = Gravity.CENTER_VERTICAL
            }
            else -> {
                background = t.pill(t.blockBase)
                setTextColor(t.textMain)
            }
        }
    }

    fun setBusy(busy: Boolean) {
        isEnabled = !busy
        alpha = if (busy) 0.6f else 1f
        text = if (busy) "正在处理…" else baseLabel
    }

    override fun setEnabled(enabled: Boolean) {
        super.setEnabled(enabled)
        alpha = if (enabled) 1f else 0.45f
    }
}

/** 胶囊分段：横向若干选项，选中胶囊连续位移（此处用背景切换近似）。 */
class PillSegmented(
    context: Context,
    val t: UiTokens,
    options: List<String>,
    private val onSelect: (Int) -> Unit,
) : LinearLayout(context) {
    private val buttons = mutableListOf<TextView>()
    var selectedIndex: Int = 0
        private set

    init {
        orientation = HORIZONTAL
        background = t.pill(t.blockBase)
        setPadding(t.dp(4), t.dp(4), t.dp(4), t.dp(4))
        options.forEachIndexed { index, option ->
            val chip = UiTokens.textView(context, t, option, 14f, 19f, t.textSub).apply {
                gravity = Gravity.CENTER
                setPadding(t.dp(14), t.dp(6), t.dp(14), t.dp(6))
                isClickable = true
                minHeight = t.dp(26)
                setOnClickListener { select(index) }
            }
            buttons.add(chip)
            addView(chip, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        }
        paintSelection()
    }

    fun select(index: Int, notify: Boolean = true) {
        if (index !in buttons.indices) return
        selectedIndex = index
        paintSelection()
        if (notify) onSelect(index)
    }

    /** 平台切换后音质档可能不同，整组重建并回到第一项。 */
    fun setOptions(options: List<String>) {
        removeAllViews()
        buttons.clear()
        options.forEachIndexed { index, option ->
            val chip = UiTokens.textView(context, t, option, 14f, 19f, t.textSub).apply {
                gravity = Gravity.CENTER
                setPadding(t.dp(14), t.dp(6), t.dp(14), t.dp(6))
                isClickable = true
                minHeight = t.dp(26)
                setOnClickListener { select(index) }
            }
            buttons.add(chip)
            addView(chip, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        }
        selectedIndex = 0
        paintSelection()
    }

    private fun paintSelection() {
        buttons.forEachIndexed { i, chip ->
            if (i == selectedIndex) {
                chip.background = t.pill(t.accentBg)
                chip.setTextColor(t.accentText)
                chip.setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            } else {
                chip.background = null
                chip.setTextColor(t.textSub)
                chip.setTypeface(Typeface.DEFAULT, Typeface.NORMAL)
            }
        }
    }
}

/** 横向滚动胶囊组（平台选择）。 */
class PillScroller(
    context: Context,
    val t: UiTokens,
    options: List<String>,
    private val onSelect: (Int) -> Unit,
) : android.widget.HorizontalScrollView(context) {
    private val chips = mutableListOf<TextView>()
    var selectedIndex: Int = 0
        private set

    init {
        isHorizontalScrollBarEnabled = false
        clipToPadding = false
        val track = row(context).apply {
            setPadding(t.dp(16), 0, t.dp(16), 0)
        }
        options.forEachIndexed { index, option ->
            val chip = UiTokens.textView(context, t, option, 14f, 19f, t.textSub).apply {
                gravity = Gravity.CENTER
                setPadding(t.dp(12), t.dp(6), t.dp(12), t.dp(6))
                isClickable = true
                minHeight = t.dp(32)
                setOnClickListener { select(index) }
            }
            chips.add(chip)
            track.addView(chip, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, t.dp(32),
            ).apply { marginEnd = t.dp(6) })
        }
        addView(track)
        paintSelection()
    }

    fun select(index: Int, notify: Boolean = true) {
        if (index !in chips.indices) return
        selectedIndex = index
        paintSelection()
        if (notify) onSelect(index)
    }

    /** 候选变化（重新读 Cookie）后整组重建，并回到第一项。 */
    fun setOptions(options: List<String>, selectFirst: Boolean = true) {
        val track = getChildAt(0) as LinearLayout
        track.removeAllViews()
        chips.clear()
        options.forEachIndexed { index, option ->
            val chip = UiTokens.textView(context, t, option, 14f, 19f, t.textSub).apply {
                gravity = Gravity.CENTER
                setPadding(t.dp(12), t.dp(6), t.dp(12), t.dp(6))
                isClickable = true
                minHeight = t.dp(32)
                setOnClickListener { select(index) }
            }
            chips.add(chip)
            track.addView(chip, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, t.dp(32),
            ).apply { marginEnd = t.dp(6) })
        }
        if (selectFirst) selectedIndex = 0
        paintSelection()
    }

    private fun paintSelection() {
        chips.forEachIndexed { i, chip ->
            if (i == selectedIndex) {
                chip.background = t.pill(t.accentBg)
                chip.setTextColor(t.accentText)
                chip.setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            } else {
                chip.background = t.pill(t.blockBase)
                chip.setTextColor(t.textSub)
                chip.setTypeface(Typeface.DEFAULT, Typeface.NORMAL)
            }
        }
    }
}

/** 指标块：标题 13/18 + 值 20/25 w600 + 脚注 13/18，同槽骨架。 */
class MetricTile(context: Context, val t: UiTokens, caption: String) : LinearLayout(context) {
    private val valueView: TextView
    private val footView: TextView
    private val skeletonBar: View

    init {
        orientation = VERTICAL
        background = t.rounded(t.blockBase, 16)
        setPadding(t.dp(10), t.dp(10), t.dp(10), t.dp(10))
        addView(UiTokens.textView(context, t, caption, 12f, 16f, t.textSub))
        valueView = UiTokens.textView(context, t, "—", 17f, 22f, t.textMain, Typeface.BOLD).margin(t, top = 2)
        addView(valueView)
        footView = UiTokens.textView(context, t, "", 12f, 16f, t.textSub).margin(t, top = 1)
        addView(footView)
        skeletonBar = View(context).apply {
            background = t.rounded(t.skeleton, 6)
            layoutParams = LinearLayout.LayoutParams(t.dp(72), t.dp(20)).apply { topMargin = t.dp(4) }
        }
        // 骨架与值占同一槽位：用可见性切换，不改变块高度
        addView(skeletonBar)
        skeletonBar.visibility = View.GONE
    }

    fun show(value: String, foot: String = "") {
        skeletonBar.visibility = View.GONE
        valueView.visibility = View.VISIBLE
        valueView.text = value
        footView.text = foot
        footView.visibility = if (foot.isEmpty()) View.GONE else View.VISIBLE
    }

    fun showLoading() {
        skeletonBar.visibility = View.VISIBLE
        valueView.visibility = View.INVISIBLE
        footView.visibility = View.INVISIBLE
    }

    fun valueViewRef(): TextView = valueView
    fun footViewRef(): TextView = footView
}

/**
 * 概览卡：外角 24，只呈现"当前源 + 登录态 + 额度"。
 *
 * long: 平台名与顶部 tab 重复，已移除；「更换」按钮也去掉——源区就在下方，滚动即可。
 * 指标字号由 20/25 收到 17/22，避免抢主动作的视觉重量。
 */
class OverviewCard(context: Context, val t: UiTokens) : LinearLayout(context) {
    val sourceLine: TextView
    val loginMetric: MetricTile
    val quotaMetric: MetricTile
    private val warningLine: TextView

    init {
        orientation = VERTICAL
        background = t.rounded(t.cardBase, 24)
        setPadding(t.dp(14), t.dp(14), t.dp(14), t.dp(14))

        sourceLine = UiTokens.textView(context, t, "未加载解析源", 13f, 18f, t.textSub, mono = true)
        addView(sourceLine)

        warningLine = UiTokens.textView(context, t, "", 13f, 18f, t.warn).margin(t, top = 6)
        warningLine.visibility = View.GONE
        addView(warningLine)

        val metrics = row(context).margin(t, top = 10)
        loginMetric = MetricTile(context, t, "登录态")
        quotaMetric = MetricTile(context, t, "额度")
        metrics.addView(loginMetric, weightRow(1f))
        metrics.addView(quotaMetric, weightRow(1f).apply { marginStart = t.dp(8) })
        addView(metrics)
    }

    /** 源与平台不匹配等需要醒目的提示；空串表示隐藏。 */
    fun setSourceWarning(message: String) {
        warningLine.text = message
        warningLine.visibility = if (message.isBlank()) View.GONE else View.VISIBLE
    }
}

/** 可折叠区块：头部行 + 内容容器，展开高度动画。 */
class ExpandableSection(
    context: Context,
    val t: UiTokens,
    headerTitle: String,
    private val headerGlyph: String? = null,
) : LinearLayout(context) {
    val header: ListRow
    private val body: LinearLayout = column(context).apply { visibility = GONE }
    var expanded: Boolean = false
        private set

    init {
        orientation = VERTICAL
        header = ListRow(context, t, headerGlyph, headerTitle).apply {
            attachTrailing(glyphView(context, t, Glyph.CHEVRON, 20, t.textSub))
            setOnClickListener { toggle() }
        }
        addView(header)
        addView(body)
    }

    fun bodyContainer(): LinearLayout = body

    fun toggle() {
        expanded = !expanded
        val target = if (expanded) View.VISIBLE else View.GONE
        if (expanded) {
            body.visibility = View.VISIBLE
            body.alpha = 0f
            body.translationY = -t.dpf(4f)
            body.animate().alpha(1f).translationY(0f).setDuration(190).start()
        } else {
            body.animate().alpha(0f).translationY(-t.dpf(4f)).setDuration(160).withEndAction {
                body.visibility = target
            }.start()
        }
        header.rotation = 0f
    }

    fun setExpanded(value: Boolean) {
        if (value != expanded) toggle()
    }
}

/** 胶囊输入框：高 44，图标 20 左内缩 12，清除按钮 24 图标 + 44 触点。 */
class PillInput(
    context: Context,
    val t: UiTokens,
    hintText: String,
    heightDp: Int = 44,
    singleLine: Boolean = true,
) : LinearLayout(context) {
    val field: android.widget.EditText
    private val clearButton: View
    private val leadingSlot: android.widget.FrameLayout

    init {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        background = t.pill(t.blockBase)
        minimumHeight = t.dp(heightDp)
        setPadding(t.dp(12), 0, t.dp(8), 0)

        leadingSlot = android.widget.FrameLayout(context).apply {
            layoutParams = LinearLayout.LayoutParams(t.dp(20), t.dp(20))
        }
        addView(leadingSlot)

        field = android.widget.EditText(context).apply {
            hint = hintText
            setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 16f)
            setTextColor(t.textMain)
            setHintTextColor(t.textSub)
            background = null
            isSingleLine = singleLine
            if (!singleLine) {
                inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE
                maxLines = 3
            }
            setPadding(t.dp(8), t.dp(10), t.dp(8), t.dp(10))
        }
        addView(field, weightRow(1f))

        clearButton = android.widget.FrameLayout(context).apply {
            layoutParams = LinearLayout.LayoutParams(t.dp(44), t.dp(44))
            addView(glyphView(context, t, Glyph.CLOSE, 20, t.textSub).apply {
                layoutParams = android.widget.FrameLayout.LayoutParams(t.dp(20), t.dp(20)).apply {
                    gravity = Gravity.CENTER
                }
            })
            visibility = GONE
            setOnClickListener {
                field.setText("")
                visibility = GONE
            }
        }
        addView(clearButton)

        field.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: android.text.Editable?) {
                clearButton.visibility = if (s.isNullOrEmpty()) GONE else VISIBLE
            }
        })
    }

    fun setLeadingGlyph(glyph: String) {
        leadingSlot.removeAllViews()
        leadingSlot.addView(glyphView(context, t, glyph, 20, t.textSub))
    }

    /**
     * 在输入框内部右侧放一个动作按钮，把"输入 + 执行"合成同一个控件。
     *
     * long: 搜索这类"填完立刻触发"的动作不需要独立一行按钮；内嵌后少一行、少一次视线跳转。
     */
    fun setTrailingAction(label: String, onClick: () -> Unit): TextView {
        val action = UiTokens.textView(context, t, label, 13f, 18f, t.onAccent, Typeface.BOLD).apply {
            gravity = Gravity.CENTER
            background = t.pill(t.accent)
            setPadding(t.dp(12), 0, t.dp(12), 0)
            isClickable = true
            minimumHeight = t.dp(30)
            minHeight = t.dp(30)
            setOnClickListener { onClick() }
        }
        addView(action, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, t.dp(30),
        ).apply { marginEnd = t.dp(4) })
        trailingAction = action
        return action
    }

    var trailingAction: TextView? = null
        private set
}

/** 日志行：等宽 12/18，左侧 3dp 竖条标记成功/失败。 */
fun logRow(context: Context, t: UiTokens, text: String, tone: String = "plain"): LinearLayout {
    val color = when (tone) {
        "ok" -> t.ok
        "err" -> t.err
        else -> t.textMain
    }
    return row(context).apply {
        gravity = Gravity.TOP
        val bar = View(context).apply {
            layoutParams = LinearLayout.LayoutParams(t.dp(3), LinearLayout.LayoutParams.MATCH_PARENT)
            setBackgroundColor(if (tone == "plain") Color.TRANSPARENT else color)
            minimumHeight = t.dp(18)
        }
        addView(bar)
        val body = UiTokens.textView(context, t, text, 12f, 18f, color, mono = true).apply {
            setPadding(t.dp(if (tone == "plain") 11 else 8), t.dp(2), 0, t.dp(2))
        }
        addView(body, weightRow(1f))
    }
}

/** 圆形/线性不确定进度。 */
class IndeterminateDot(context: Context, val t: UiTokens, private val sizeDp: Int = 16) : View(context) {
    private val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
        style = android.graphics.Paint.Style.STROKE
        strokeWidth = t.dpf(2f)
        color = t.accent
        strokeCap = android.graphics.Paint.Cap.ROUND
    }
    private var startAngle = 0f
    private val animator = android.animation.ValueAnimator.ofFloat(0f, 360f).apply {
        duration = 900
        repeatCount = android.animation.ValueAnimator.INFINITE
        interpolator = android.view.animation.LinearInterpolator()
        addUpdateListener {
            startAngle = it.animatedValue as Float
            invalidate()
        }
    }

    init {
        layoutParams = LinearLayout.LayoutParams(t.dp(sizeDp), t.dp(sizeDp))
        animator.start()
    }

    override fun onDraw(canvas: android.graphics.Canvas) {
        val r = (width.coerceAtMost(height) / 2f) - paint.strokeWidth
        canvas.drawArc(width / 2f - r, height / 2f - r, width / 2f + r, height / 2f + r, startAngle, 280f, false, paint)
    }

    override fun onDetachedFromWindow() {
        animator.cancel()
        super.onDetachedFromWindow()
    }
}

/**
 * 胶囊进度条：高 8，轨道 insetBase，填充 accent。
 *
 * long: 不确定态只在真正缓冲时开启，且用有限步进的 ValueAnimator 驱动；
 * 早期版本在 onDraw 里 postInvalidateDelayed 每帧重绘，会让界面永不空闲，
 * 既费电也让辅助功能取不到稳定状态。
 */
class PillProgress(context: Context, val t: UiTokens) : View(context) {
    private var fraction = 0f
    private var indeterminate = false
    private var sweep = 0f
    private val trackPaint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { color = t.insetBase }
    private val fillPaint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { color = t.accent }
    private var progressAnimator: android.animation.ValueAnimator? = null
    private var sweepAnimator: android.animation.ValueAnimator? = null

    /** 拖动回调：拖动中实时给预览比例，松手给最终比例。 */
    var onSeek: ((Float) -> Unit)? = null
    private var dragging = false
    private var dragFraction = 0f

    init {
        // long: 视觉只占 8dp，但要靠透明内边距把触点抬到 44dp，符合最小触控尺寸。
        layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, t.dp(28))
        setPadding(0, t.dp(10), 0, t.dp(10))
        isClickable = true
        setOnTouchListener { view, event ->
            val usable = (view.width - view.paddingLeft - view.paddingRight).coerceAtLeast(1)
            val local = (event.x - view.paddingLeft).coerceIn(0f, usable.toFloat())
            when (event.actionMasked) {
                android.view.MotionEvent.ACTION_DOWN, android.view.MotionEvent.ACTION_MOVE -> {
                    dragging = true
                    dragFraction = local / usable
                    view.parent?.requestDisallowInterceptTouchEvent(true)
                    invalidate()
                    true
                }
                android.view.MotionEvent.ACTION_UP -> {
                    dragging = false
                    onSeek?.invoke(local / usable)
                    view.parent?.requestDisallowInterceptTouchEvent(false)
                    invalidate()
                    true
                }
                android.view.MotionEvent.ACTION_CANCEL -> {
                    dragging = false
                    view.parent?.requestDisallowInterceptTouchEvent(false)
                    invalidate()
                    true
                }
                else -> false
            }
        }
    }

    fun setProgress(value: Float) {
        stopSweep()
        indeterminate = false
        val target = value.coerceIn(0f, 1f)
        progressAnimator?.cancel()
        if (!isAttachedToWindow) {
            fraction = target
            invalidate()
            return
        }
        progressAnimator = android.animation.ValueAnimator.ofFloat(fraction, target).apply {
            duration = 300
            interpolator = android.view.animation.LinearInterpolator()
            addUpdateListener {
                fraction = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    /** 只有确实在等未知总量时才调用；传入 false 会立即停止动画。 */
    fun setIndeterminate(active: Boolean = true) {
        if (active == indeterminate) return
        indeterminate = active
        progressAnimator?.cancel()
        if (active) {
            startSweep()
        } else {
            stopSweep()
            fraction = 0f
            invalidate()
        }
    }

    private fun startSweep() {
        if (sweepAnimator != null || !isAttachedToWindow) return
        sweepAnimator = android.animation.ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 1100
            repeatCount = android.animation.ValueAnimator.INFINITE
            interpolator = android.view.animation.LinearInterpolator()
            addUpdateListener {
                sweep = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    private fun stopSweep() {
        sweepAnimator?.cancel()
        sweepAnimator = null
    }

    override fun onDetachedFromWindow() {
        progressAnimator?.cancel()
        stopSweep()
        super.onDetachedFromWindow()
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (indeterminate) startSweep()
    }

    override fun onDraw(canvas: android.graphics.Canvas) {
        val left = paddingLeft.toFloat()
        val right = (width - paddingRight).toFloat()
        val top = paddingTop.toFloat()
        val bottom = (height - paddingBottom).toFloat()
        val r = (bottom - top) / 2f
        canvas.drawRoundRect(left, top, right, bottom, r, r, trackPaint)
        val shown = if (dragging) dragFraction else fraction
        if (indeterminate) {
            val w = (right - left) * 0.3f
            val x = left + (right - left - w) * sweep
            canvas.drawRoundRect(x, top, x + w, bottom, r, r, fillPaint)
        } else if (shown > 0f) {
            canvas.drawRoundRect(left, top, left + (right - left) * shown, bottom, r, r, fillPaint)
            // 拖动时给一个把手点，明确当前落点
            if (dragging) {
                val cx = left + (right - left) * shown
                val pr = r * 1.6f
                canvas.drawCircle(cx, (top + bottom) / 2f, pr, fillPaint)
            }
        }
    }
}

/** 悬浮胶囊 Dock：基础高 62，内 padding 4，左右 21。 */
class DockBar(
    context: Context,
    val t: UiTokens,
    items: List<Pair<String, String>>,
    private val onSelect: (Int) -> Unit,
) : LinearLayout(context) {
    private val cells = mutableListOf<LinearLayout>()
    var selectedIndex: Int = 0
        private set

    init {
        orientation = HORIZONTAL
        background = t.pill(t.cardBase)
        elevation = t.dpf(6f)
        setPadding(t.dp(4), t.dp(4), t.dp(4), t.dp(4))
        items.forEachIndexed { index, (glyph, label) ->
            val cell = column(context).apply {
                gravity = Gravity.CENTER
                minimumHeight = t.dp(54)
                isClickable = true
                addView(glyphView(context, t, glyph, 24, t.textSub).apply {
                    layoutParams = LinearLayout.LayoutParams(t.dp(24), t.dp(24)).apply { gravity = Gravity.CENTER }
                })
                addView(UiTokens.textView(context, t, label, 10f, 14f, t.textSub).apply {
                    gravity = Gravity.CENTER
                }, LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply { topMargin = t.dp(2) })
                setOnClickListener { select(index) }
            }
            cells.add(cell)
            addView(cell, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        }
        paintSelection()
    }

    fun select(index: Int, notify: Boolean = true) {
        if (index !in cells.indices) return
        selectedIndex = index
        paintSelection()
        if (notify) onSelect(index)
    }

    private fun paintSelection() {
        cells.forEachIndexed { i, cell ->
            val selected = i == selectedIndex
            cell.background = if (selected) t.pill(t.accentBg) else null
            val glyph = cell.getChildAt(0) as GlyphView
            // GlyphView 颜色在构造时固定，这里通过重绘替换实现着色
            val label = cell.getChildAt(1) as TextView
            label.setTextColor(if (selected) t.accentText else t.textSub)
            glyph.alpha = if (selected) 1f else 0.72f
            glyph.invalidate()
        }
    }
}

/** 空态：图形 + 标题 + 说明 + CTA。 */
fun emptyState(
    context: Context,
    t: UiTokens,
    glyph: String,
    title: String,
    message: String,
    ctaLabel: String? = null,
    onCta: (() -> Unit)? = null,
): LinearLayout = column(context).apply {
    gravity = Gravity.CENTER_HORIZONTAL
    setPadding(t.dp(24), t.dp(48), t.dp(24), t.dp(24))
    val art = android.widget.FrameLayout(context).apply {
        layoutParams = LinearLayout.LayoutParams(t.dp(140), t.dp(140))
        addView(glyphView(context, t, glyph, 96, t.skeleton).apply {
            layoutParams = android.widget.FrameLayout.LayoutParams(t.dp(96), t.dp(96)).apply { gravity = Gravity.CENTER }
        })
    }
    addView(art)
    addView(UiTokens.textView(context, t, title, 17f, 22f, t.textMain, Typeface.BOLD).apply {
        gravity = Gravity.CENTER
    }.margin(t, top = 8))
    addView(UiTokens.textView(context, t, message, 13f, 18f, t.textSub).apply {
        gravity = Gravity.CENTER
    }.margin(t, top = 6))
    if (ctaLabel != null && onCta != null) {
        addView(PillButton(context, t, ctaLabel, "tonal", 34) { onCta() }.apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, t.dp(34),
            ).apply { topMargin = t.dp(16) }
        })
    }
}

/**
 * 页签栏：文字 + 选中项底部指示条，不用胶囊按钮。
 *
 * long: 页签强调"当前在哪个页面"，视觉上是水平分区而不是可点按钮；
 * 选中项用主色文字 + 2dp 指示条，未选中用次文字，底部一条细分割线收口。
 */
class TabBar(
    context: Context,
    val t: UiTokens,
    labels: List<String>,
    private val onSelect: (Int) -> Unit,
) : LinearLayout(context) {
    private val cells = mutableListOf<LinearLayout>()
    private val indicators = mutableListOf<View>()
    private val titles = mutableListOf<TextView>()
    var selectedIndex: Int = 0
        private set

    init {
        orientation = HORIZONTAL
        labels.forEachIndexed { index, label ->
            val cell = column(context).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                isClickable = true
                setPadding(0, t.dp(8), 0, 0)
                setOnClickListener { select(index) }
            }
            val title = UiTokens.textView(context, t, label, 15f, 20f, t.textSub).apply {
                gravity = Gravity.CENTER
            }
            titles.add(title)
            cell.addView(title, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT,
            ))
            // 指示条固定高度占位，避免选中时布局跳动
            val indicator = View(context).apply {
                setBackgroundColor(android.graphics.Color.TRANSPARENT)
                layoutParams = LinearLayout.LayoutParams(t.dp(20), t.dp(2)).apply { topMargin = t.dp(6) }
            }
            indicators.add(indicator)
            cell.addView(indicator)
            cells.add(cell)
            addView(cell, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        }
        paint()
    }

    fun select(index: Int, notify: Boolean = true) {
        if (index !in cells.indices) return
        selectedIndex = index
        paint()
        if (notify) onSelect(index)
    }

    private fun paint() {
        cells.forEachIndexed { i, cell ->
            val selected = i == selectedIndex
            titles[i].setTextColor(if (selected) t.accent else t.textSub)
            titles[i].setTypeface(Typeface.DEFAULT, if (selected) Typeface.BOLD else Typeface.NORMAL)
            indicators[i].setBackgroundColor(if (selected) t.accent else android.graphics.Color.TRANSPARENT)
            cell.alpha = 1f
        }
    }
}

/**
 * 纯图标按钮：圆形浅底 + 线性图标，不带任何文字。
 *
 * long: 用在空间紧张处（如播放控制行）。触点仍按 44dp 保证可点。
 */
class IconPillButton(
    context: Context,
    val t: UiTokens,
    glyph: String,
    sizeDp: Int = 36,
    private val onClick: () -> Unit,
) : android.widget.FrameLayout(context) {
    private val glyphView: GlyphView

    init {
        layoutParams = LinearLayout.LayoutParams(t.dp(sizeDp + 8), t.dp(sizeDp + 8))
        background = t.pill(t.blockBase)
        isClickable = true
        isFocusable = true
        glyphView = glyphView(context, t, glyph, sizeDp - 14, t.textMain).apply {
            layoutParams = android.widget.FrameLayout.LayoutParams(t.dp(sizeDp - 14), t.dp(sizeDp - 14)).apply {
                gravity = Gravity.CENTER
            }
        }
        addView(glyphView)
        setOnClickListener { if (isEnabled) onClick() }
    }

    /**
     * 运行时换图标（暂停 ↔ 播放）。
     *
     * long: 只替换内部的 GlyphView，按钮尺寸与背景保持不变，避免切换时布局跳动。
     */
    fun setGlyph(glyph: String) {
        val side = t.dp(32 - 14)
        removeAllViews()
        addView(glyphView(context, t, glyph, 32 - 14, t.textMain).apply {
            layoutParams = android.widget.FrameLayout.LayoutParams(side, side).apply { gravity = Gravity.CENTER }
        })
    }

    override fun setEnabled(enabled: Boolean) {
        super.setEnabled(enabled)
        alpha = if (enabled) 1f else 0.4f
    }
}
