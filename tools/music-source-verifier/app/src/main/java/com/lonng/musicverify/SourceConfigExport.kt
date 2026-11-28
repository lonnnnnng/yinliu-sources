package com.lonng.musicverify

/** long: 只整理用户主动选择的登录候选，复制时不请求网络，也不拼接其他候选账号。 */
internal object SourceConfigExport {
    private const val MAX_LENGTH = 4096
    private val devicePattern = Regex("[a-zA-Z0-9_-]{1,128}")

    fun web(sourceId: String, cookie: String): String {
        require(sourceId in setOf("wy", "kw", "tx", "mg")) { "请切换到网页登录渠道" }
        val values = parse(cookie)
        // long: 网易源只必需MUSIC_U，减少把网页统计Cookie或其他无关登录字段带入播放源。
        if (sourceId == "wy") {
            val musicU = values["MUSIC_U"].orEmpty()
            require(musicU.isNotBlank()) { "当前候选没有 MUSIC_U，请重新登录或选择另一个 Cookie 来源" }
            return "MUSIC_U=$musicU"
        }
        return encode(values)
    }

    fun kugou(cookie: String): String {
        val values = parse(cookie)
        val token = values["token"].orEmpty()
        val userId = values["userid"].orEmpty()
        require(token.isNotBlank() && userId.isNotEmpty() && userId.all { it in '0'..'9' } && userId.any { it != '0' }) {
            "当前候选缺少有效 token / userid，请选择酷狗概念版二维码登录态"
        }
        val mid = deviceValue(values, "KUGOU_API_MID", "mid")
        val guid = deviceValue(values, "KUGOU_API_GUID", "guid")
        // long: 二维码接口的“-”只是未登记占位，不能作为真实设备指纹交给音源。
        val dfid = values["dfid"].orEmpty().takeUnless { it == "-" }.orEmpty()
        require(listOf(mid, guid, dfid).all { it.isEmpty() || devicePattern.matches(it) }) {
            "当前候选设备信息格式无效，请重新扫码"
        }
        require(dfid.isEmpty() || mid.isNotEmpty()) { "当前 dfid 缺少配对 MID，请重新扫码；不要手工拼接设备信息" }
        val result = linkedMapOf("token" to token, "userid" to userId)
        if (mid.isNotEmpty()) result["KUGOU_API_MID"] = mid
        if (guid.isNotEmpty()) result["KUGOU_API_GUID"] = guid
        if (dfid.isNotEmpty()) result["dfid"] = dfid
        return encode(result)
    }

    private fun deviceValue(values: Map<String, String>, canonical: String, alias: String): String {
        val first = values[canonical].orEmpty()
        val second = values[alias].orEmpty()
        require(first.isEmpty() || second.isEmpty() || first == second) { "当前候选设备信息冲突，请重新扫码" }
        return first.ifEmpty { second }
    }

    private fun parse(cookie: String): LinkedHashMap<String, String> {
        require(cookie.isNotBlank()) { "请先读取登录态，并选择非匿名 Cookie 来源" }
        require(cookie.length <= MAX_LENGTH && cookie.none { it.code < 32 || it.code == 127 }) {
            "登录配置必须是单行且不超过4096字符"
        }
        val values = linkedMapOf<String, String>()
        cookie.split(';').forEach { part ->
            val pair = part.trim()
            if (pair.isEmpty()) return@forEach
            val at = pair.indexOf('=')
            require(at > 0) { "当前 Cookie 格式无效，请重新读取登录态" }
            val key = pair.substring(0, at).trim()
            val value = pair.substring(at + 1).trim()
            require(key.isNotEmpty() && key.none { it.isWhitespace() }) { "当前 Cookie 字段格式无效，请重新读取登录态" }
            // long: 同名凭据冲突时不能随意选一个账号值；错误消息只描述类别，不包含原文。
            require(!values.containsKey(key) || values[key] == value) { "当前 Cookie 存在冲突字段，请选择单一来源后重试" }
            values[key] = value
        }
        require(values.values.any { it.isNotEmpty() }) { "当前候选没有可复制的登录参数" }
        return values
    }

    private fun encode(values: Map<String, String>): String {
        val text = values.entries.joinToString(";") { "${it.key}=${it.value}" }
        require(text.length <= MAX_LENGTH) { "整理后的配置超过4096字符，未复制" }
        return text
    }
}
