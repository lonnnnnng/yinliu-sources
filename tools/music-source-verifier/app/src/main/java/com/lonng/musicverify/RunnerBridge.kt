package com.lonng.musicverify

import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.util.Base64
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Headers
import okhttp3.FormBody
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URI
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.spec.X509EncodedKeySpec
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

class RunnerBridge(
    private val webView: WebView,
    private val onTrace: (String) -> Unit,
    private val onInitialized: (JSONObject) -> Unit,
    private val onConfigView: (JSONObject) -> Unit,
    private val onConfigSaved: (JSONObject) -> Unit,
    private val onCompleted: (Long, JSONObject) -> Unit,
) {
    private val random = SecureRandom()
    private val calls = ConcurrentHashMap<Int, Call>()
    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .callTimeout(60, TimeUnit.SECONDS)
        .addNetworkInterceptor { chain ->
            val host = chain.request().url.host.lowercase(Locale.ROOT)
            if (host !in allowedHosts) throw IOException("请求跳转到未允许的域名")
            if (!chain.request().url.isHttps) throw IOException("接口请求必须使用 HTTPS")
            // long: 多个平台都在允许列表中，但跨主机跳转不能把原平台 Cookie 或鉴权头带到另一个平台。
            val request = if (host != chain.call().request().url.host) chain.request().newBuilder()
                .removeHeader("Cookie").removeHeader("Authorization").build() else chain.request()
            chain.proceed(request)
        }
        .build()

    @JavascriptInterface
    fun ready() = onTrace("LX 运行时已就绪")

    @JavascriptInterface
    fun scriptLoaded() = onTrace("解析脚本已加载")

    @JavascriptInterface
    fun initialized(raw: String) {
        runOnUiThread { onInitialized(JSONObject(raw)) }
    }

    @JavascriptInterface
    fun configView(raw: String) {
        runOnUiThread { onConfigView(JSONObject(raw)) }
    }

    @JavascriptInterface
    fun configSaved(raw: String) {
        runOnUiThread { onConfigSaved(JSONObject(raw)) }
    }

    @JavascriptInterface
    fun completed(id: Int, raw: String) {
        runOnUiThread { onCompleted(id.toLong(), JSONObject(raw)) }
    }

    @JavascriptInterface
    fun trace(message: String) {
        // long: LX 脚本日志可能夹带 URL 参数，验证器只接受固定状态文本，不把其原文写入界面。
        onTrace(if (message.length > 256) "脚本输出已省略" else "脚本提示：${redact(message)}")
    }

    @JavascriptInterface
    fun cancel(id: Int) {
        calls.remove(id)?.cancel()
    }

    @JavascriptInterface
    fun request(id: Int, raw: String) {
        val payload = try { JSONObject(raw) } catch (_: Throwable) {
            finishHttp(id, error = "请求参数无法解析")
            return
        }
        val url = payload.optString("url")
        val options = payload.optJSONObject("options") ?: JSONObject()
        val uri = try { URI(url) } catch (_: Throwable) { null }
        val host = uri?.host?.lowercase(Locale.ROOT)
        if (uri == null || uri.scheme != "https" || host !in allowedHosts) {
            finishHttp(id, error = "请求目标不在平台接口允许列表")
            return
        }

        val method = options.optString("method", "GET").uppercase(Locale.ROOT)
        if (method !in setOf("GET", "POST", "PUT", "HEAD")) {
            finishHttp(id, error = "请求方法不在验证器允许范围")
            return
        }
        val timeoutMs = options.optLong("timeout", 15_000L).coerceIn(1_000L, 60_000L)
        val headerObject = options.optJSONObject("headers") ?: JSONObject()
        val headers = try {
            Headers.Builder().apply {
                val iterator = headerObject.keys()
                while (iterator.hasNext()) {
                    val key = iterator.next()
                    val value = headerObject.optString(key)
                    require(!key.equals("Cookie", true) || value.length <= maxCookieLength) {
                        "Cookie 长度超过脚本上限"
                    }
                    add(key, value)
                }
            }.build()
        } catch (error: Throwable) {
            finishHttp(id, error = error.message ?: "请求头格式无效")
            return
        }
        val body = try { requestBody(options, headers) } catch (error: Throwable) {
            finishHttp(id, error = error.message ?: "请求体格式无效")
            return
        }
        val request = try {
            Request.Builder().url(url).headers(headers).method(method, body).build()
        } catch (error: Throwable) {
            finishHttp(id, error = error.message ?: "请求格式无效")
            return
        }

        // long: 日志只保留路由、签名是否存在、Cookie 是否存在和响应业务码，避免凭据或签名 URL 落入诊断记录。
        onTrace(formatRequestTrace(request.url, method, headers))
        val call = client.newBuilder().callTimeout(timeoutMs, TimeUnit.MILLISECONDS).build().newCall(request)
        calls[id] = call
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, error: IOException) {
                calls.remove(id, call)
                finishHttp(id, error = if (call.isCanceled()) "请求已取消" else "网络请求失败或超时")
            }

            override fun onResponse(call: Call, response: okhttp3.Response) {
                calls.remove(id, call)
                response.use {
                    try {
                        if ((response.body?.contentLength() ?: 0L) > maxResponseBytes) {
                            throw IOException("接口响应超过大小限制")
                        }
                        // long: 未声明 Content-Length 的响应也要边读边限流，不能先全部分配到内存再检查。
                        val bytes = response.body?.byteStream()?.use { input ->
                            val output = java.io.ByteArrayOutputStream()
                            val buffer = ByteArray(8192)
                            while (true) {
                                val count = input.read(buffer)
                                if (count < 0) break
                                if (output.size() + count > maxResponseBytes) throw IOException("接口响应超过大小限制")
                                output.write(buffer, 0, count)
                            }
                            output.toByteArray()
                        } ?: ByteArray(0)
                        if (bytes.size > maxResponseBytes) throw IOException("接口响应超过大小限制")
                        val headersJson = JSONObject()
                        for (name in listOf("ssa-code", "content-type", "content-length", "accept-ranges")) {
                            response.header(name)?.let { headersJson.put(name, it.take(256)) }
                        }
                        val responseJson = JSONObject()
                            .put("statusCode", response.code)
                            .put("statusMessage", response.message.take(128))
                            .put("headers", headersJson)
                        val business = safeBusinessCode(bytes)
                        onTrace("HTTP ${response.code} ${request.url.host}${request.url.encodedPath}${business?.let { " · $it" } ?: ""}")
                        if (options.optBoolean("binary", false)) {
                            responseJson.put("bodyBase64", Base64.encodeToString(bytes, Base64.NO_WRAP))
                        } else {
                            responseJson.put("bodyText", bytes.toString(Charsets.UTF_8))
                        }
                        finishHttp(id, response = responseJson)
                    } catch (_: Throwable) {
                        finishHttp(id, error = "读取接口响应失败")
                    }
                }
            }
        })
    }

    @JavascriptInterface
    fun crypto(action: String, raw: String): String {
        return try {
            val data = JSONObject(raw)
            when (action) {
                "md5" -> JSONObject.quote(md5(data.optString("value")))
                "randomBytes" -> {
                    val size = data.optInt("size", 0)
                    require(size in 0..1_048_576) { "随机字节长度超出范围" }
                    val bytes = ByteArray(size).also(random::nextBytes)
                    bytes.toJsonArray().toString()
                }
                "aesEncrypt" -> aesEncrypt(data).toJsonArray().toString()
                "rsaEncrypt" -> rsaEncrypt(data).toJsonArray().toString()
                else -> throw IllegalArgumentException("不支持的加密操作")
            }
        } catch (error: Throwable) {
            JSONObject().put("error", error.message ?: "加密操作失败").toString()
        }
    }

    private fun requestBody(options: JSONObject, headers: Headers): okhttp3.RequestBody? {
        val mediaType = headers["Content-Type"]?.toMediaTypeOrNull()
        if (options.has("bodyBase64")) {
            return Base64.decode(options.getString("bodyBase64"), Base64.DEFAULT).toRequestBody(mediaType)
        }
        // long: 网易云 EAPI 使用 lx.request 的 form 参数；忽略表单会把合法签名变成空 POST。
        options.optJSONObject("form")?.let { form ->
            return FormBody.Builder().apply {
                form.keys().forEach { key -> add(key, form.optString(key)) }
            }.build()
        }
        if (!options.has("body") || options.isNull("body")) return null
        val value = options.get("body")
        val raw = if (value is String) value else value.toString()
        return raw.toRequestBody(mediaType)
    }

    private fun aesEncrypt(data: JSONObject): ByteArray {
        val mode = data.getString("mode").lowercase(Locale.ROOT)
        val key = data.getJSONArray("key").toByteArray()
        val bytes = data.getJSONArray("bytes").toByteArray()
        val transformation = when (mode) {
            "aes-128-cbc" -> "AES/CBC/PKCS5Padding"
            "aes-128-ecb" -> "AES/ECB/PKCS5Padding"
            else -> throw IllegalArgumentException("AES 模式不支持")
        }
        require(key.size == 16) { "AES-128 密钥长度无效" }
        val cipher = Cipher.getInstance(transformation)
        val secretKey = SecretKeySpec(key, "AES")
        if (mode == "aes-128-cbc") {
            val iv = data.getJSONArray("iv").toByteArray()
            require(iv.size == 16) { "AES-CBC IV 长度无效" }
            cipher.init(Cipher.ENCRYPT_MODE, secretKey, IvParameterSpec(iv))
        } else {
            cipher.init(Cipher.ENCRYPT_MODE, secretKey)
        }
        return cipher.doFinal(bytes)
    }

    private fun rsaEncrypt(data: JSONObject): ByteArray {
        val pem = data.getString("key")
        val der = Base64.decode(pem.replace(Regex("-----[^-]+-----|\\s"), ""), Base64.DEFAULT)
        val publicKey = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(der))
        val cipher = Cipher.getInstance("RSA/ECB/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, publicKey)
        return cipher.doFinal(data.getJSONArray("bytes").toByteArray())
    }

    private fun md5(value: String): String = MessageDigest.getInstance("MD5")
        .digest(value.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it.toInt() and 0xff) }

    private fun finishHttp(id: Int, response: JSONObject? = null, error: String? = null) {
        val wire = JSONObject().apply {
            if (response != null) put("response", response) else put("error", redact(error ?: "请求失败"))
        }.toString()
        val js = "window.__lx_http_complete__($id,${JSONObject.quote(wire)});"
        runOnUiThread { webView.evaluateJavascript(js, null) }
    }

    private fun formatRequestTrace(url: okhttp3.HttpUrl, method: String, headers: Headers): String {
        val names = headers.names().sorted().joinToString(",")
        val hasCookie = headers["Cookie"]?.isNotBlank() == true
        val hasSignature = url.queryParameterNames.any { it.equals("signature", true) || it.equals("sign", true) }
        val queryNames = url.queryParameterNames.sorted().joinToString(",")
        return buildString {
            append("$method ${url.host}${url.encodedPath}")
            if (queryNames.isNotEmpty()) append(" · 参数[$queryNames]")
            append(" · 头[$names]")
            append(" · Cookie=${if (hasCookie) "已发送" else "未发送"}")
            if (hasSignature) append(" · 签名参数=已生成")
        }
    }

    private fun safeBusinessCode(bytes: ByteArray): String? {
        return try {
            val json = JSONObject(bytes.toString(Charsets.UTF_8))
            val values = listOf("status_code", "error_code", "errcode", "code", "status")
                .mapNotNull { name -> json.opt(name)?.takeIf { it !is JSONObject && it !is JSONArray }?.let { "$name=$it" } }
            values.take(3).joinToString(" ").takeIf { it.isNotBlank() }
        } catch (_: Throwable) { null }
    }

    private fun redact(value: String): String = value
        .replace(Regex("(?i)(token|cookie|signature|sign|authorization|key)=([^&;\\s]+)"), "$1=[已脱敏]")
        .take(512)

    private fun runOnUiThread(block: () -> Unit) {
        webView.post(block)
    }

    private fun ByteArray.toJsonArray() = JSONArray().also { array -> forEach { array.put(it.toInt() and 0xff) } }
    private fun JSONArray.toByteArray(): ByteArray = ByteArray(length()) { getInt(it).toByte() }

    private companion object {
        const val maxResponseBytes = 16 * 1024 * 1024
        const val maxCookieLength = 4096
        // long: 清单只放行"解析源实际会请求的接口域"。酷我畅听走 wapi.kuwo.cn，
        // nmobi/anymatch 是取址 CDN 调度域，缺了会让源在验证器里报"请求目标不在允许列表"。
        val allowedHosts = setOf(
            "mobi.kuwo.cn", "nmobi.kuwo.cn", "anymatch.kuwo.cn", "wapi.kuwo.cn",
            "search.kuwo.cn", "u.y.qq.com", "interface3.music.163.com",
            "gateway.kugou.com", "m.kugou.com", "trackercdn.kugou.com", "userservice.kugou.com",
            "app.c.nf.migu.cn", "c.musicapp.migu.cn",
        )
    }
}
