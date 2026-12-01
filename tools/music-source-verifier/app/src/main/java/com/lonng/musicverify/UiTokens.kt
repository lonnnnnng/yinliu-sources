package com.lonng.musicverify

import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView

/**
 * FlClash / Prism 风格的设计令牌。
 *
 * long: View 体系没有 superellipse，圆角这里用 roundRect 近似；不在代码或界面里声称与参考应用逐帧一致。
 */
class UiTokens(context: Context, forcedDark: Boolean? = null) {
    private val density = context.resources.displayMetrics.density
    // long: forcedDark=null 表示跟随系统；true/false 是用户在设置里的显式选择。
    private val dark = forcedDark ?: ((context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
        Configuration.UI_MODE_NIGHT_YES)

    val pageBase: Int
    val cardBase: Int
    val blockBase: Int
    val insetBase: Int
    val textMain: Int
    val textSub: Int
    val accent: Int
    val onAccent: Int
    val accentBg: Int
    val accentText: Int
    val divider: Int
    val ok: Int
    val warn: Int
    val err: Int
    val skeleton: Int

    init {
        if (dark) {
            pageBase = Color.parseColor("#111214")
            cardBase = Color.parseColor("#1D1E22")
            blockBase = Color.parseColor("#292A30")
            insetBase = Color.parseColor("#35363E")
            textMain = Color.parseColor("#F4F4F6")
            textSub = Color.parseColor("#B9BBC5")
            accent = Color.parseColor("#9BC2FF")
            onAccent = Color.parseColor("#003063")
            accentBg = Color.parseColor("#263C5B")
            accentText = Color.parseColor("#B4D0FF")
            divider = Color.parseColor("#41424B")
            ok = Color.parseColor("#9AD7A5")
            warn = Color.parseColor("#F0C46A")
            err = Color.parseColor("#FFB4AB")
            skeleton = Color.parseColor("#35363E")
        } else {
            pageBase = Color.parseColor("#F2F1F6")
            cardBase = Color.parseColor("#FCFAFD")
            blockBase = Color.parseColor("#ECEBF0")
            insetBase = Color.parseColor("#E4E3E9")
            textMain = Color.parseColor("#1C1D22")
            textSub = Color.parseColor("#62636D")
            accent = Color.parseColor("#0066CC")
            onAccent = Color.parseColor("#FFFFFF")
            accentBg = Color.parseColor("#E3EDFF")
            accentText = Color.parseColor("#135AC8")
            divider = Color.parseColor("#D8D7DF")
            ok = Color.parseColor("#246B38")
            warn = Color.parseColor("#7A5100")
            err = Color.parseColor("#B3261E")
            skeleton = Color.parseColor("#E4E3E9")
        }
    }

    /** 当前是否深色主题（跟随系统）。 */
    fun isDark(): Boolean = dark

    fun dp(value: Int): Int = (value * density).toInt()
    fun dpf(value: Float): Float = value * density

    /** 连续圆角的近似：View 体系用 roundRect。 */
    fun rounded(fill: Int, radiusDp: Int, strokeWidthDp: Int = 0, strokeColor: Int = Color.TRANSPARENT): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(fill)
            cornerRadius = dpf(radiusDp.toFloat())
            if (strokeWidthDp > 0) setStroke(dp(strokeWidthDp), strokeColor)
        }

    /** 只圆上两角，用于底部操作带。 */
    fun roundedTop(fill: Int, radiusDp: Int): GradientDrawable = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        setColor(fill)
        cornerRadii = floatArrayOf(
            dpf(radiusDp.toFloat()), dpf(radiusDp.toFloat()),
            dpf(radiusDp.toFloat()), dpf(radiusDp.toFloat()),
            0f, 0f, 0f, 0f,
        )
    }

    /** 胶囊：半径取高度一半。 */
    fun pill(fill: Int): GradientDrawable = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        setColor(fill)
        cornerRadius = dpf(999f)
    }

    companion object {
        fun textView(
            context: Context,
            tokens: UiTokens,
            content: String = "",
            sizeSp: Float = 17f,
            lineHeightSp: Float = 22f,
            color: Int = tokens.textMain,
            weight: Int = Typeface.NORMAL,
            mono: Boolean = false,
        ): TextView = TextView(context).apply {
            text = content
            setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
            setTextColor(color)
            setTypeface(if (mono) Typeface.MONOSPACE else Typeface.DEFAULT, weight)
            setLineSpacing(tokens.dpf(lineHeightSp - sizeSp * 1.15f).coerceAtLeast(0f), 1f)
            includeFontPadding = false
        }
    }
}

/** 通用线性图标：用几何图形自绘，避免 emoji 充当功能图标。 */
object Glyph {
    const val LINK = "link"
    const val FOLDER = "folder"
    const val CLOUD = "cloud"
    const val SEARCH = "search"
    const val CLOSE = "close"
    const val COPY = "copy"
    const val CHECK = "check"
    const val CHEVRON = "chevron"
    const val SHIELD = "shield"
    const val PLAY = "play"
    const val CHART = "chart"
    const val SETTINGS = "settings"
    const val REFRESH = "refresh"
    const val TRASH = "trash"
    const val USER = "user"
    const val PAUSE = "pause"
    const val REPLAY = "replay"
}

/** 把图标名映射成一段可读的矢量描述，由 GlyphView 负责绘制。 */
fun glyphView(context: Context, tokens: UiTokens, glyph: String, sizeDp: Int = 20, color: Int = tokens.textSub): GlyphView =
    GlyphView(context, glyph, color).apply {
        layoutParams = LinearLayout.LayoutParams(tokens.dp(sizeDp), tokens.dp(sizeDp))
    }

/** 轻量矢量图标控件：只画本应用用到的十几种形状。 */
class GlyphView(context: Context, private val glyph: String, private val color: Int) : View(context) {
    private val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
        style = android.graphics.Paint.Style.STROKE
        strokeWidth = 1.8f * resources.displayMetrics.density
        strokeCap = android.graphics.Paint.Cap.ROUND
        strokeJoin = android.graphics.Paint.Join.ROUND
        this.color = this@GlyphView.color
    }

    override fun onDraw(canvas: android.graphics.Canvas) {
        val w = width.toFloat()
        val h = height.toFloat()
        val c = w / 2f
        val r = w * 0.32f
        when (glyph) {
            Glyph.CLOSE -> {
                canvas.drawLine(c - r, c - r, c + r, c + r, paint)
                canvas.drawLine(c + r, c - r, c - r, c + r, paint)
            }
            Glyph.CHEVRON -> {
                canvas.drawLine(c - r * 0.5f, c - r * 0.6f, c + r * 0.4f, c, paint)
                canvas.drawLine(c + r * 0.4f, c, c - r * 0.5f, c + r * 0.6f, paint)
            }
            Glyph.CHECK -> {
                canvas.drawLine(c - r, c, c - r * 0.2f, c + r * 0.7f, paint)
                canvas.drawLine(c - r * 0.2f, c + r * 0.7f, c + r, c - r * 0.7f, paint)
            }
            Glyph.SEARCH -> {
                canvas.drawCircle(c - r * 0.2f, c - r * 0.2f, r * 0.75f, paint)
                canvas.drawLine(c + r * 0.35f, c + r * 0.35f, c + r, c + r, paint)
            }
            Glyph.FOLDER -> {
                canvas.drawRoundRect(c - r, c - r * 0.75f, c + r, c + r * 0.8f, 2f, 2f, paint)
                canvas.drawLine(c - r, c - r * 0.35f, c + r * 0.2f, c - r * 0.35f, paint)
            }
            Glyph.CLOUD -> {
                canvas.drawRoundRect(c - r, c - r * 0.3f, c + r, c + r * 0.7f, r * 0.5f, r * 0.5f, paint)
                canvas.drawCircle(c - r * 0.35f, c - r * 0.35f, r * 0.45f, paint)
            }
            Glyph.LINK -> {
                canvas.drawOval(c - r, c - r * 0.5f, c + r * 0.1f, c + r * 0.5f, paint)
                canvas.drawOval(c - r * 0.1f, c - r * 0.5f, c + r, c + r * 0.5f, paint)
            }
            Glyph.COPY -> {
                canvas.drawRoundRect(c - r * 0.9f, c - r * 0.9f, c + r * 0.2f, c + r * 0.2f, 2f, 2f, paint)
                canvas.drawRoundRect(c - r * 0.2f, c - r * 0.2f, c + r * 0.9f, c + r * 0.9f, 2f, 2f, paint)
            }
            Glyph.TRASH -> {
                canvas.drawLine(c - r, c - r * 0.5f, c + r, c - r * 0.5f, paint)
                canvas.drawRoundRect(c - r * 0.7f, c - r * 0.3f, c + r * 0.7f, c + r * 0.9f, 2f, 2f, paint)
            }
            Glyph.SHIELD -> {
                val path = android.graphics.Path().apply {
                    moveTo(c, c - r)
                    lineTo(c + r * 0.8f, c - r * 0.6f)
                    lineTo(c + r * 0.8f, c + r * 0.2f)
                    quadTo(c + r * 0.6f, c + r * 0.9f, c, c + r)
                    quadTo(c - r * 0.6f, c + r * 0.9f, c - r * 0.8f, c + r * 0.2f)
                    lineTo(c - r * 0.8f, c - r * 0.6f)
                    close()
                }
                canvas.drawPath(path, paint)
            }
            Glyph.PAUSE -> {
                val barW = r * 0.35f
                paint.style = android.graphics.Paint.Style.FILL
                canvas.drawRoundRect(c - r * 0.5f, c - r * 0.8f, c - r * 0.5f + barW, c + r * 0.8f, barW / 2f, barW / 2f, paint)
                canvas.drawRoundRect(c + r * 0.5f - barW, c - r * 0.8f, c + r * 0.5f, c + r * 0.8f, barW / 2f, barW / 2f, paint)
            }
            Glyph.REPLAY -> {
                // |◀ ：左侧竖线 + 右向三角反向（指向左），播放器里最通用的"回到开头"
                canvas.drawLine(c - r * 0.95f, c - r * 0.75f, c - r * 0.95f, c + r * 0.75f, paint)
                paint.style = android.graphics.Paint.Style.FILL
                val tri = android.graphics.Path().apply {
                    moveTo(c + r * 0.8f, c - r * 0.78f)
                    lineTo(c - r * 0.62f, c)
                    lineTo(c + r * 0.8f, c + r * 0.78f)
                    close()
                }
                canvas.drawPath(tri, paint)
            }
            Glyph.PLAY -> {
                paint.style = android.graphics.Paint.Style.FILL
                val path = android.graphics.Path().apply {
                    moveTo(c - r * 0.5f, c - r * 0.8f)
                    lineTo(c + r * 0.85f, c)
                    lineTo(c - r * 0.5f, c + r * 0.8f)
                    close()
                }
                canvas.drawPath(path, paint)
            }
            Glyph.CHART -> {
                canvas.drawLine(c - r * 0.7f, c + r, c - r * 0.7f, c - r * 0.1f, paint)
                canvas.drawLine(c, c + r, c, c - r * 0.7f, paint)
                canvas.drawLine(c + r * 0.7f, c + r, c + r * 0.7f, c - r * 0.4f, paint)
            }
            Glyph.SETTINGS -> {
                canvas.drawCircle(c, c, r * 0.45f, paint)
                canvas.drawCircle(c, c, r * 0.9f, paint)
            }
            Glyph.REFRESH -> {
                canvas.drawArc(c - r, c - r, c + r, c + r, 40f, 280f, false, paint)
                canvas.drawLine(c + r * 0.2f, c - r, c + r * 0.95f, c - r * 0.6f, paint)
            }
            Glyph.USER -> {
                canvas.drawCircle(c, c - r * 0.35f, r * 0.45f, paint)
                canvas.drawArc(c - r * 0.85f, c + r * 0.05f, c + r * 0.85f, c + r * 1.5f, 180f, 180f, false, paint)
            }
            else -> canvas.drawCircle(c, c, r * 0.7f, paint)
        }
        if (paint.style == android.graphics.Paint.Style.FILL) {
            paint.style = android.graphics.Paint.Style.STROKE
        }
    }
}

/** 便捷：给 View 套一个背景。 */
fun <T : View> T.withBackground(drawable: android.graphics.drawable.Drawable?): T = apply { background = drawable }

/**
 * 便捷：设置外边距。泛型返回类型保证链式调用不丢失具体控件类型。
 *
 * long: 必须在 layoutParams 为 null 时也生效——控件的 layoutParams 要到 addView 才会被赋值，
 * 之前这里只在已有 params 时写 margin，导致「addView 之前链式调用的 margin 全部静默丢失」，
 * 表现为按钮/标题贴在一起。
 */
fun <T : View> T.margin(tokens: UiTokens, left: Int = 0, top: Int = 0, right: Int = 0, bottom: Int = 0): T = apply {
    val existing = layoutParams
    val width = existing?.width ?: LinearLayout.LayoutParams.WRAP_CONTENT
    val height = existing?.height ?: LinearLayout.LayoutParams.WRAP_CONTENT
    val lp = when (existing) {
        is LinearLayout.LayoutParams -> existing
        is android.widget.FrameLayout.LayoutParams -> existing
        else -> LinearLayout.LayoutParams(width, height)
    }
    lp.setMargins(tokens.dp(left), tokens.dp(top), tokens.dp(right), tokens.dp(bottom))
    layoutParams = lp
}

/** 便捷：匹配父宽、内容高。 */
fun wrapRow(): LinearLayout.LayoutParams =
    LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)

/**
 * 匹配父宽 + 自带外边距。
 * long: addView(child, params) 会用传入的 params 覆盖 child 自己的 layoutParams，
 * 之前统一传 matchWrap() 导致控件上链式设置的 margin 全部丢失；需要间距时用这个。
 */
fun matchWrapM(t: UiTokens, left: Int = 0, top: Int = 0, right: Int = 0, bottom: Int = 0): LinearLayout.LayoutParams =
    LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT,
    ).apply { setMargins(t.dp(left), t.dp(top), t.dp(right), t.dp(bottom)) }

/** 便捷：宽自适应、固定高（用于标题行右侧的小按钮），入参为 dp。 */
fun wrapDp(tokens: UiTokens, heightDp: Int): LinearLayout.LayoutParams = LinearLayout.LayoutParams(
    LinearLayout.LayoutParams.WRAP_CONTENT, tokens.dp(heightDp),
)

/** 便捷：权重行。 */
fun weightRow(weight: Float): LinearLayout.LayoutParams =
    LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, weight)

/** 便捷：垂直容器。 */
fun column(context: Context): LinearLayout = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }

/** 便捷：水平容器。 */
fun row(context: Context): LinearLayout = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }

/** 便捷：居中容器。 */
fun center(context: Context): LinearLayout = LinearLayout(context).apply { gravity = Gravity.CENTER }
