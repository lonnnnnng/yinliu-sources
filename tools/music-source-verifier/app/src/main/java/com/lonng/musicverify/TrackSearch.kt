package com.lonng.musicverify

import android.text.Html
import android.util.Base64
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

data class TestTrack(val name: String, val singer: String, val seconds: Long, val info: JSONObject) {
    override fun toString() = "$name · ${singer.ifBlank { "歌手未知" }} · " +
        if (seconds > 0) "${seconds / 60}:${(seconds % 60).toString().padStart(2, '0')}" else "时长待核对"
}

/** long: 搜索只获取歌曲标识和完整时长；播放取址仍交给打包的五份 LX 脚本，便于复核真实源行为。 */
class TrackSearch(private val trace: (String) -> Unit) {
    private val client = OkHttpClient.Builder().callTimeout(20, TimeUnit.SECONDS).build()

    fun search(provider: Provider, keyword: String, cookie: String): List<TestTrack> {
        require(keyword.isNotBlank()) { "请先输入歌曲名或歌手" }
        return when (provider.sourceId) {
            "kw" -> {
                val params = mapOf("client" to "kt", "all" to keyword, "pn" to "0", "rn" to "20",
                    "uid" to "794762570", "ver" to "kwplayer_ar_9.2.2.1", "vipver" to "1", "show_copyright_off" to "1",
                    "newver" to "1", "ft" to "music", "cluster" to "0", "strategy" to "2012", "encoding" to "utf8",
                    "rformat" to "json", "vermerge" to "1", "mobi" to "1", "issubtitle" to "1")
                val root = get("https://search.kuwo.cn/r.s", params, provider, cookie)
                root.optJSONArray("abslist").objects().mapNotNull { item ->
                    val id = item.first("MUSICRID", "musicrid", "id").removePrefix("MUSIC_")
                    track(item.first("SONGNAME", "name"), item.first("ARTIST", "artist"), item.optLong("DURATION"),
                        JSONObject().put("songmid", id).put("albumId", item.first("ALBUMID", "albumId")))
                }
            }
            "wy" -> {
                val root = get("https://music.163.com/api/search/get/web", mapOf("s" to keyword, "type" to "1", "offset" to "0", "limit" to "20"), provider, cookie)
                require(root.optInt("code") == 200) { "网易云搜索业务码 ${root.optInt("code")}" }
                root.optJSONObject("result")?.optJSONArray("songs").objects().mapNotNull { item ->
                    val artists = item.optJSONArray("ar") ?: item.optJSONArray("artists")
                    val album = item.optJSONObject("al") ?: item.optJSONObject("album")
                    track(item.optString("name"), artists.names(), item.optLong("dt", item.optLong("duration")) / 1000,
                        JSONObject().put("songmid", item.optString("id")).put("albumId", album?.optString("id").orEmpty()))
                }
            }
            "kg" -> {
                val root = get("https://songsearch.kugou.com/song_search_v2", mapOf("keyword" to keyword, "page" to "1", "pagesize" to "20",
                    "platform" to "WebFilter", "tag" to "em", "filter" to "2", "iscorrection" to "1", "privilege_filter" to "0"), provider, "")
                root.optJSONObject("data")?.optJSONArray("lists").objects().mapNotNull { item ->
                    val hash = item.first("FileHash", "hash", "Hash")
                    track(item.first("SongName", "songname"), item.first("SingerName", "singername"), item.optLong("Duration", item.optLong("duration")),
                        // long: 酷狗高音质对应独立文件 hash，不能只换 quality 参数而丢失搜索结果里的资源标识。
                        JSONObject().put("hash", hash).put("songmid", hash).put("albumId", item.first("AlbumID", "album_id"))
                            .put("hq_hash", item.first("HQFileHash", "hash320")).put("hash320", item.first("HQFileHash", "hash320"))
                            .put("sq_hash", item.first("SQFileHash", "hashFlac")).put("hashFlac", item.first("SQFileHash", "hashFlac"))
                            .put("album_audio_id", item.first("MixSongID", "ID")))
                }
            }
            "mg" -> {
                val root = get("https://app.c.nf.migu.cn/MIGUM2.0/v1.0/content/search_all.do", mapOf("isCopyright" to "1", "isCorrect" to "1",
                    "text" to keyword, "pageNo" to "1", "pageSize" to "20", "searchSwitch" to "{\"song\":1,\"album\":0,\"singer\":0,\"tagSong\":0,\"mvSong\":0,\"songlist\":0,\"bestShow\":0}"), provider, cookie)
                require(root.optString("code", "000000") == "000000") { "咪咕搜索业务码 ${root.optString("code")}" }
                root.optJSONObject("songResultData")?.optJSONArray("result").objects().mapNotNull { item ->
                    track(item.first("songName", "name"), miguSinger(item), miguSeconds(item), JSONObject()
                            .put("songmid", item.first("copyrightId", "contentId", "songId"))
                            .put("copyrightId", item.optString("copyrightId")).put("contentId", item.optString("contentId"))
                            .put("albumId", item.optString("albumId")))
                }
            }
            else -> qqSearch(provider, keyword, cookie)
        }.take(20)
    }

    fun verifyTrack(provider: Provider, track: TestTrack, cookie: String): TestTrack {
        if (provider.sourceId != "mg") return track
        // long: 咪咕搜索可能没有时长，且相近关键词会返回别的歌；按所选 contentId 查详情后才能比较试听时长。
        val id = track.info.optString("contentId")
        require(id.isNotBlank()) { "所选咪咕歌曲缺少 contentId，请重新搜索" }
        val root = get("https://app.c.nf.migu.cn/MIGUM2.0/v1.0/content/resourceinfo.do",
            mapOf("resourceType" to "2", "resourceId" to id), provider, cookie)
        require(root.optString("code", "000000") == "000000") { "咪咕歌曲详情请求失败" }
        val detail = root.optJSONArray("resource")?.optJSONObject(0) ?: error("咪咕没有返回所选歌曲详情")
        val title = detail.first("songName", "name")
        require(title.equals(track.name, true)) { "咪咕详情歌名与所选歌曲不一致，已停止取址" }
        val seconds = miguSeconds(detail)
        require(seconds > 0) { "咪咕详情没有完整时长，无法排除试听" }
        return track(title, miguSinger(detail).ifBlank { track.singer }, seconds, JSONObject(track.info.toString()))!!
    }

    private fun miguSinger(item: JSONObject): String = item.first("singer", "singerName").ifBlank {
        (item.optJSONArray("singerList") ?: item.optJSONArray("singers") ?: item.optJSONArray("artists")).names()
    }

    private fun miguSeconds(item: JSONObject): Long {
        val duration = item.optLong("duration")
        if (duration > 0) return duration
        val raw = item.first("length")
        if (raw.contains(':')) return raw.split(':').fold(0L) { value, part -> value * 60 + (part.toLongOrNull() ?: 0) }
        return (raw.toLongOrNull() ?: 0) / 1000
    }

    private fun qqSearch(provider: Provider, keyword: String, cookie: String): List<TestTrack> {
        // long: QQ 搜索签名必须针对实际发送的同一份 JSON 文本，重新序列化会改变签名对应的字节。
        val comm = JSONObject().put("ct", "11").put("cv", "14090508").put("v", "14090508").put("tmeAppID", "qqmusic")
        mapOf("phonetype" to "EBG-AN10", "deviceScore" to "553.47", "devicelevel" to "50", "newdevicelevel" to "20",
            "rom" to "HuaWei/EMOTION/EmotionUI_14.2.0", "os_ver" to "12", "OpenUDID" to "0", "OpenUDID2" to "0",
            "QIMEI36" to "0", "udid" to "0", "chid" to "0", "aid" to "0", "oaid" to "0", "taid" to "0", "tid" to "0",
            "wid" to "0", "uid" to "0", "sid" to "0", "modeSwitch" to "6", "teenMode" to "0", "ui_mode" to "2", "nettype" to "1020", "v4ip" to "")
            .forEach { (key, value) -> comm.put(key, value) }
        val param = JSONObject().put("search_type", 0).put("searchid", System.nanoTime().toString()).put("query", keyword)
            .put("page_num", 1).put("num_per_page", 20).put("highlight", 0).put("nqc_flag", 0).put("multi_zhida", 0)
            .put("cat", 2).put("grp", 1).put("sin", 0).put("sem", 0)
        val body = JSONObject().put("comm", comm).put("req", JSONObject().put("module", "music.search.SearchCgiService")
            .put("method", "DoSearchForQQMusicMobile").put("param", param)).toString()
        val url = "https://u.y.qq.com/cgi-bin/musics.fcg".toHttpUrl().newBuilder().addQueryParameter("sign", qqSign(body)).build()
        val builder = Request.Builder().url(url).header("User-Agent", "QQMusic 14090508(android 12)")
            .header("Referer", provider.mediaReferer()).post(body.toRequestBody("application/json; charset=utf-8".toMediaType()))
        if (cookie.isNotBlank()) builder.header("Cookie", cookie)
        val root = execute(builder.build())
        val req = root.optJSONObject("req") ?: error("QQ 搜索结果缺少 req")
        require(req.optInt("code") == 0) { "QQ 搜索业务码 ${req.optInt("code")}" }
        return req.optJSONObject("data")?.optJSONObject("body")?.optJSONArray("item_song").objects().mapNotNull { item ->
            val album = item.optJSONObject("album")
            track(item.first("title", "name"), item.optJSONArray("singer").names(), item.optLong("interval"),
                JSONObject().put("songmid", item.optString("mid")).put("albumId", album?.optString("mid").orEmpty())
                    .put("strMediaMid", item.optJSONObject("file")?.optString("media_mid").orEmpty()))
        }
    }

    private fun get(base: String, params: Map<String, String>, provider: Provider, cookie: String): JSONObject {
        val url = base.toHttpUrl().newBuilder().apply { params.forEach { (key, value) -> addQueryParameter(key, value) } }.build()
        val builder = Request.Builder().url(url).header("User-Agent", provider.mediaUserAgent()).header("Referer", provider.mediaReferer())
        if (cookie.isNotBlank()) builder.header("Cookie", cookie)
        return execute(builder.get().build())
    }

    private fun execute(request: Request): JSONObject = client.newCall(request).execute().use { response ->
        trace("搜索 ${request.url.host}${request.url.encodedPath} · HTTP ${response.code}")
        require(response.isSuccessful) { "搜索 HTTP ${response.code}" }
        val text = response.body?.string().orEmpty().replace(Regex(",\\s*([}\\]])"), "$1")
        require(text.isNotBlank()) { "搜索接口返回空响应" }
        JSONObject(text)
    }

    private fun track(name: String, singer: String, duration: Long, info: JSONObject): TestTrack? {
        val title = Html.fromHtml(name, Html.FROM_HTML_MODE_LEGACY).toString().trim()
        if (title.isEmpty()) return null
        val artist = Html.fromHtml(singer, Html.FROM_HTML_MODE_LEGACY).toString().trim()
        return TestTrack(title, artist, duration, info.put("name", title).put("singer", artist).put("interval", duration.toString()))
    }

    private fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }
    private fun JSONArray?.names() = objects().joinToString(" / ") { it.optString("name") }
    private fun JSONObject.first(vararg keys: String) = keys.firstNotNullOfOrNull { key -> optString(key).takeIf { it.isNotBlank() && it != "null" } }.orEmpty()

    private fun qqSign(text: String): String {
        val hash = MessageDigest.getInstance("SHA-1").digest(text.toByteArray()).joinToString("") { "%02x".format(it.toInt() and 255) }
        val xor = intArrayOf(89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179)
        val bytes = ByteArray(20) { (xor[it] xor hash.substring(it * 2, it * 2 + 2).toInt(16)).toByte() }
        val middle = Base64.encodeToString(bytes, Base64.NO_WRAP).replace(Regex("[\\\\/+=]"), "")
        val first = intArrayOf(23, 14, 6, 36, 16, 40, 7, 19).joinToString("") { hash.getOrNull(it)?.toString().orEmpty() }
        val last = intArrayOf(16, 1, 32, 12, 19, 27, 8, 5).joinToString("") { hash[it].toString() }
        return "zzc$first$middle$last".lowercase()
    }
}
