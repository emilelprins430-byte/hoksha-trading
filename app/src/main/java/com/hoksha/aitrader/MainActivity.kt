package com.hoksha.aitrader

import android.annotation.SuppressLint
import android.graphics.Color
import android.os.Bundle
import android.util.Xml
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import org.json.JSONArray
import org.json.JSONObject
import org.xmlpull.v1.XmlPullParser
import java.io.StringReader
import java.util.concurrent.TimeUnit

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0a0e17"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = false
            settings.allowFileAccess = true
            settings.allowContentAccess = false
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            webViewClient = WebViewClient()
            webChromeClient = WebChromeClient()
            addJavascriptInterface(HokshaNative(), "HokshaNative")
        }

        setContentView(webView)
        webView.loadUrl("file:///android_asset/index.html")
    }

    override fun onDestroy() {
        scope.cancel()
        if (this::webView.isInitialized) {
            webView.destroy()
        }
        super.onDestroy()
    }

    private fun emitJs(js: String) {
        runOnUiThread {
            if (this@MainActivity::webView.isInitialized) {
                webView.evaluateJavascript(js, null)
            }
        }
    }

    private fun parseRssItems(xmlText: String, sourceName: String, maxItems: Int = 5): List<JSONObject> {
        val items = mutableListOf<JSONObject>()
        try {
            val parser = Xml.newPullParser()
            parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, false)
            parser.setInput(StringReader(xmlText))
            var event = parser.eventType
            var inItem = false
            var title = ""
            var link = ""
            var pubDate = ""
            while (event != XmlPullParser.END_DOCUMENT && items.size < maxItems) {
                when (event) {
                    XmlPullParser.START_TAG -> {
                        val tag = parser.name?.lowercase() ?: ""
                        if (tag == "item" || tag == "entry") {
                            inItem = true
                            title = ""
                            link = ""
                            pubDate = ""
                        } else if (inItem) {
                            when (tag) {
                                "title" -> title = parser.nextText()?.trim().orEmpty()
                                "link" -> {
                                    val href = parser.getAttributeValue(null, "href")
                                    link = if (!href.isNullOrBlank()) href else parser.nextText()?.trim().orEmpty()
                                }
                                "pubdate", "updated", "published" -> pubDate = parser.nextText()?.trim().orEmpty()
                            }
                        }
                    }
                    XmlPullParser.END_TAG -> {
                        val tag = parser.name?.lowercase() ?: ""
                        if ((tag == "item" || tag == "entry") && inItem) {
                            if (title.isNotBlank()) {
                                items.add(
                                    JSONObject()
                                        .put("source", sourceName)
                                        .put("url", if (link.isNotBlank()) link else JSONObject.NULL)
                                        .put("title", title)
                                        .put("publishedAt", if (pubDate.isNotBlank()) pubDate else JSONObject.NULL)
                                )
                            }
                            inItem = false
                        }
                    }
                }
                event = parser.next()
            }
        } catch (_: Exception) {
            // Return whatever valid items were parsed without crashing
        }
        return items
    }

    private fun mt5Request(action: String, baseUrl: String, path: String, token: String, bodyJson: String? = null) {
        scope.launch {
            val cleanBase = baseUrl.trim().trimEnd('/')
            val fullUrl = cleanBase + path
            val req = if (bodyJson == null) {
                BridgeRequestFactory.buildSafeGet(fullUrl, token)
            } else {
                BridgeRequestFactory.buildSafePost(fullUrl, bodyJson, token)
            }
            if (req == null) {
                val err = JSONObject()
                    .put("ok", false)
                    .put("action", action)
                    .put("error", "INVALID_MT5_URL")
                    .put("message_ar", "يجب أن يستخدم جسر MT5 رابط HTTPS صالح.")
                emitJs("window.onMT5Result && window.onMT5Result(${err});")
                return@launch
            }
            try {
                httpClient.newCall(req).execute().use { res ->
                    val raw = res.body?.string().orEmpty()
                    val payload = try { JSONObject(raw) } catch (_: Exception) { JSONObject().put("raw", raw) }
                    payload.put("action", action).put("httpStatus", res.code)
                    emitJs("window.onMT5Result && window.onMT5Result(${payload});")
                }
            } catch (_: Exception) {
                val err = JSONObject()
                    .put("ok", false)
                    .put("action", action)
                    .put("error", "NETWORK_ERROR")
                    .put("message_ar", "تعذر الاتصال بجسر MT5 — تحقق من الشبكة وتشغيل الخادم.")
                emitJs("window.onMT5Result && window.onMT5Result(${err});")
            }
        }
    }

    inner class HokshaNative {
        @JavascriptInterface
        fun getAppVersion(): String = "1.8.1"

        @JavascriptInterface
        fun getTradingMode(): String = "DUAL_MODE_PAPER_DEFAULT"

        @JavascriptInterface
        fun mt5Health(baseUrl: String, token: String) = mt5Request("health", baseUrl, "/health", token)

        @JavascriptInterface
        fun mt5Account(baseUrl: String, token: String) = mt5Request("account", baseUrl, "/account", token)

        @JavascriptInterface
        fun mt5Positions(baseUrl: String, token: String) = mt5Request("positions", baseUrl, "/positions", token)

        @JavascriptInterface
        fun mt5Order(baseUrl: String, token: String, payloadJson: String) {
            val parsed = try { JSONObject(payloadJson) } catch (_: Exception) { null }
            if (parsed == null) {
                val err = JSONObject().put("ok", false).put("action", "order").put("error", "INVALID_PAYLOAD")
                emitJs("window.onMT5Result && window.onMT5Result(${err});")
                return
            }
            val mode = parsed.optString("account_mode", "DEMO").uppercase()
            if (mode == "LIVE") {
                val confirmed = parsed.optBoolean("user_explicit_live_approval", false) &&
                    parsed.optBoolean("safety_tests_passed", false) &&
                    parsed.optString("confirmation_token", "").isNotBlank()
                if (!confirmed) {
                    val blocked = JSONObject()
                        .put("ok", false)
                        .put("blocked", true)
                        .put("action", "order")
                        .put("error", "LIVE_CONFIRMATION_REQUIRED")
                        .put("message_ar", "تم حظر الأمر الحقيقي: يتطلب تأكيداً صريحاً ومستقلاً من المستخدم.")
                    emitJs("window.onMT5Result && window.onMT5Result(${blocked});")
                    return
                }
            }
            mt5Request("order", baseUrl, "/order", token, parsed.toString())
        }

        @JavascriptInterface
        fun fetchOfficialNews() {
            scope.launch {
                val results = JSONArray()
                var errors = 0
                for (feedUrl in BridgeRequestFactory.getOfficialNewsFeeds()) {
                    val req = BridgeRequestFactory.buildSafeGet(feedUrl) ?: continue
                    try {
                        httpClient.newCall(req).execute().use { res ->
                            if (res.isSuccessful) {
                                val xml = res.body?.string().orEmpty()
                                val src = when {
                                    feedUrl.contains("federalreserve") -> "Federal Reserve"
                                    feedUrl.contains("bls.gov") -> "BLS"
                                    feedUrl.contains("bea.gov") -> "BEA"
                                    else -> feedUrl
                                }
                                for (item in parseRssItems(xml, src, 5)) {
                                    results.put(item)
                                }
                            } else {
                                errors++
                            }
                        }
                    } catch (_: Exception) {
                        errors++
                    }
                }
                val statusMsg = if (results.length() > 0) {
                    "تم جلب ${results.length()} خبراً رسمياً (${errors} أخطاء)"
                } else {
                    "تعذر الوصول إلى المصادر الاقتصادية الرسمية حالياً"
                }
                emitJs("window.onNativeNewsResult && window.onNativeNewsResult(${results}, ${JSONObject.quote(statusMsg)});")
            }
        }
    }
}
