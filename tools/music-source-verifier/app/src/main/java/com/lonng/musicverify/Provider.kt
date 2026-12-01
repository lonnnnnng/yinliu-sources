package com.lonng.musicverify

data class Provider(
    val title: String,
    val sourceId: String,
    val scriptFile: String,
    val loginUrl: String,
    val loginOrigin: String,
    val apiCookieUrls: List<String>,
    val idLabel: String,
    /** 页签上的精简名，避免长标题撑破一行。 */
    val shortTitle: String = title,
    val qualities: List<String> = listOf("128k", "320k", "flac"),
    val experimentalLogin: Boolean = false,
)

object Providers {
    val all = listOf(
        Provider(
            title = "酷我音乐",
            shortTitle = "酷我",
            sourceId = "kw",
            scriptFile = "kuwo.js",
            loginUrl = "https://www.kuwo.cn/",
            loginOrigin = "https://www.kuwo.cn/",
            apiCookieUrls = listOf("https://mobi.kuwo.cn/mobi.s"),
            idLabel = "酷我 songmid / RID",
            // long: 酷我 0.3.0 起不声明 flac（明文取址对 flac 一律回落 128k），
            // 界面同步收敛，避免让用户选中一个必然报错的档位。
            qualities = listOf("128k", "320k"),
        ),
        Provider(
            title = "网易云音乐",
            shortTitle = "网易云",
            sourceId = "wy",
            scriptFile = "netease.js",
            loginUrl = "https://music.163.com/",
            loginOrigin = "https://music.163.com/",
            apiCookieUrls = listOf("https://interface3.music.163.com/eapi/song/enhance/player/url/v1"),
            idLabel = "网易云数字歌曲 ID",
        ),
        Provider(
            title = "酷狗概念版",
            shortTitle = "酷狗",
            sourceId = "kg",
            scriptFile = "kugou-concept.js",
            loginUrl = "https://h5.kugou.com/apps/loginQRCode/html/index.html",
            loginOrigin = "https://h5.kugou.com/",
            apiCookieUrls = listOf("https://gateway.kugou.com/v5/url"),
            idLabel = "酷狗 32 位 hash",
            experimentalLogin = true,
        ),
        Provider(
            title = "QQ 音乐",
            shortTitle = "QQ",
            sourceId = "tx",
            scriptFile = "qqmusic.js",
            loginUrl = "https://y.qq.com/",
            loginOrigin = "https://y.qq.com/",
            apiCookieUrls = listOf("https://u.y.qq.com/cgi-bin/musicu.fcg"),
            idLabel = "QQ songmid",
        ),
        Provider(
            title = "咪咕音乐",
            shortTitle = "咪咕",
            sourceId = "mg",
            scriptFile = "migu.js",
            loginUrl = "https://music.migu.cn/",
            loginOrigin = "https://music.migu.cn/",
            apiCookieUrls = listOf(
                "https://c.musicapp.migu.cn/MIGUM2.0/v2.1/content/listen-url",
                "https://app.c.nf.migu.cn/MIGUM2.0/v1.0/content/search_all.do",
            ),
            idLabel = "咪咕版权 ID（可留空，按标题搜索）",
            qualities = listOf("128k"),
        ),
    )

    fun bySourceId(id: String) = all.first { it.sourceId == id }
}

fun Provider.mediaReferer(): String = when (sourceId) {
    "kw" -> "https://www.kuwo.cn/"
    "tx" -> "https://y.qq.com/"
    "wy" -> "https://music.163.com/"
    "kg" -> "https://www.kugou.com/"
    else -> "https://music.migu.cn/"
}

fun Provider.mediaUserAgent(): String = when (sourceId) {
    "mg" -> "Android_migu/7.41.13 okhttp/3.12.13"
    "kg" -> "Android15-1070-11083-46-0-DiscoveryDRADProtocol-wifi"
    else -> "Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36"
}

data class CookieCandidate(val label: String, val value: String, val host: String)
