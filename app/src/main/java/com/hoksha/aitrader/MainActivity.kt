package com.hoksha.aitrader

import android.annotation.SuppressLint
import android.graphics.Color
import android.content.Intent
import android.net.Uri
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
        .callTimeout(25, TimeUnit.SECONDS)
        .build()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0a0e17"))
            settings.javaScriptEnabled = true
            // The UI persists only non-secret preferences; access tokens stay in session memory.
            settings.domStorageEnabled = true
            settings.allowFileAccess = true
            settings.allowContentAccess = false
            settings.javaScriptCanOpenWindowsAutomatically = false
            settings.setSupportMultipleWindows(false)
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean {
                    if (url.startsWith("file:///android_asset/", ignoreCase = true)) return false
                    if (url.startsWith("https://", ignoreCase = true)) {
                        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                    }
                    return true
                }
            }
            webChromeClient = WebChromeClient()
            addJavascriptInterface(HokshaNative(), "HokshaNative")
        }
        setContentView(webView)
        webView.loadUrl("file:///android_asset/index.html")
    }

    override fun onDestroy() {
        scope.cancel()
        if (this::webView.isInitialized) webView.destroy()
        super.onDestroy()
    }

    private fun emitJs(js: String) {
        runOnUiThread {
            if (this@MainActivity::webView.isInitialized) webView.evaluateJavascript(js, null)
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
                                items.add(JSONObject()
                                    .put("source", sourceName)
                                    .put("url", if (link.startsWith("https://")) link else JSONObject.NULL)
                                    .put("title", title)
                                    .put("publishedAt", if (pubDate.isNotBlank()) pubDate else JSONObject.NULL))
                            }
                            inItem = false
                        }
                    }
                }
                event = parser.next()
            }
        } catch (_: Exception) {
            // A broken feed must not crash the app; already parsed valid items are retained.
        }
        return items
    }

    private fun mt5Request(action: String, baseUrl: String, path: String, token: String, bodyJson: String? = null) {
        scope.launch {
            val cleanBase = baseUrl.trim().trimEnd('/')
            val request = if (bodyJson == null) {
                BridgeRequestFactory.buildSafeGet(cleanBase + path, token)
            } else {
                BridgeRequestFactory.buildSafePost(cleanBase + path, bodyJson, token)
            }
            if (request == null) {
                val error = JSONObject().put("ok", false).put("action", action)
                    .put("error", "INVALID_MT5_URL")
                    .put("message_ar", "يجب استخدام رابط HTTPS صالح لجسر MT5.")
                emitJs("window.onMT5Result && window.onMT5Result($error);")
                return@launch
            }
            try {
                httpClient.newCall(request).execute().use { response ->
                    val raw = response.body?.string().orEmpty()
                    val payload = try { JSONObject(raw) } catch (_: Exception) { JSONObject().put("raw", raw) }
                    payload.put("action", action).put("httpStatus", response.code)
                    if (!response.isSuccessful && !payload.has("ok")) payload.put("ok", false)
                    emitJs("window.onMT5Result && window.onMT5Result($payload);")
                }
            } catch (_: Exception) {
                val error = JSONObject().put("ok", false).put("action", action)
                    .put("error", "NETWORK_ERROR")
                    .put("message_ar", "تعذر الاتصال بجسر MT5. تحقق من الخادم والشبكة.")
                emitJs("window.onMT5Result && window.onMT5Result($error);")
            }
        }
    }

    inner class HokshaNative {
        @JavascriptInterface fun getAppVersion(): String = "1.8.2"
        @JavascriptInterface fun getTradingMode(): String = "PAPER_DEFAULT_LIVE_SERVER_GATED"
        @JavascriptInterface fun mt5Health(baseUrl: String, token: String) = mt5Request("health", baseUrl, "/health", token)
        @JavascriptInterface fun mt5Account(baseUrl: String, token: String) = mt5Request("account", baseUrl, "/account", token)
        @JavascriptInterface fun mt5Positions(baseUrl: String, token: String) = mt5Request("positions", baseUrl, "/positions", token)

        @JavascriptInterface
        fun mt5ArmLive(baseUrl: String, token: String, payloadJson: String) {
            val parsed = try { JSONObject(payloadJson) } catch (_: Exception) { null }
            if (parsed == null) {
                val error = JSONObject().put("ok", false).put("action", "arm_live").put("error", "INVALID_PAYLOAD")
                emitJs("window.onMT5Result && window.onMT5Result($error);")
                return
            }
            // The server checks its own LIVE switch, the actual REAL account and the explicit approval.
            mt5Request("arm_live", baseUrl, "/live/arm", token, parsed.toString())
        }

        @JavascriptInterface
        fun mt5Order(baseUrl: String, token: String, payloadJson: String) {
            val parsed = try { JSONObject(payloadJson) } catch (_: Exception) { null }
            if (parsed == null) {
                val error = JSONObject().put("ok", false).put("action", "order").put("error", "INVALID_PAYLOAD")
                emitJs("window.onMT5Result && window.onMT5Result($error);")
                return
            }
            val mode = parsed.optString("account_mode", "DEMO").uppercase()
            if (mode == "LIVE") {
                val confirmed = parsed.optBoolean("user_explicit_live_approval", false) &&
                    parsed.optBoolean("safety_tests_passed", false) &&
                    parsed.optString("confirmation_token", "").isNotBlank()
                if (!confirmed) {
                    val blocked = JSONObject().put("ok", false).put("blocked", true)
                        .put("action", "order").put("error", "LIVE_CONFIRMATION_REQUIRED")
                        .put("message_ar", "تم حظر أمر LIVE: يلزم تصريح خادمي صالح لمرة واحدة.")
                    emitJs("window.onMT5Result && window.onMT5Result($blocked);")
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
                    val request = BridgeRequestFactory.buildSafeGet(feedUrl) ?: continue
                    try {
                        httpClient.newCall(request).execute().use { response ->
                            if (response.isSuccessful) {
                                val xml = response.body?.string().orEmpty()
                                val source = when {
                                    feedUrl.contains("federalreserve") -> "Federal Reserve"
                                    feedUrl.contains("bls.gov") -> "BLS"
                                    feedUrl.contains("bea.gov") -> "BEA"
                                    feedUrl.contains("news.un.org") -> "United Nations News"
                                    else -> "Official source"
                                }
                                parseRssItems(xml, source, 5).forEach { results.put(it) }
                            } else errors++
                        }
                    } catch (_: Exception) { errors++ }
                }
                val status = if (results.length() > 0) "تم جلب ${results.length()} خبراً رسمياً (${errors} أخطاء)" else "تعذر جلب الأخبار الرسمية حالياً"
                emitJs("window.onNativeNewsResult && window.onNativeNewsResult($results, ${JSONObject.quote(status)});")
            }
        }
    }
}
