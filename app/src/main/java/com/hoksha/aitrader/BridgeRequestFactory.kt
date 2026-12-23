package com.hoksha.aitrader

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

object BridgeRequestFactory {
    private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()

    private val ALLOWED_NEWS_FEEDS = listOf(
        "https://www.federalreserve.gov/feeds/press_all.xml",
        "https://www.bls.gov/feed/bls_latest.rss",
        "https://apps.bea.gov/rss/rss.xml",
        "https://news.un.org/feed/subscribe/en/news/all/rss.xml"
    )

    fun isValidHttpsUrl(rawUrl: String): Boolean {
        val parsed = rawUrl.trim().toHttpUrlOrNull() ?: return false
        return parsed.isHttps
    }

    fun buildSafeGet(rawUrl: String, bearerToken: String? = null): Request? {
        if (!isValidHttpsUrl(rawUrl)) return null
        val builder = Request.Builder()
            .url(rawUrl.trim())
            .header("Accept", "application/json, application/xml, text/xml;q=0.9")
            .get()
        if (!bearerToken.isNullOrBlank()) builder.header("Authorization", "Bearer ${bearerToken.trim()}")
        return builder.build()
    }

    fun buildSafePost(rawUrl: String, jsonBody: String, bearerToken: String? = null): Request? {
        if (!isValidHttpsUrl(rawUrl)) return null
        val builder = Request.Builder()
            .url(rawUrl.trim())
            .header("Accept", "application/json")
            .post(jsonBody.toRequestBody(JSON_MEDIA_TYPE))
        if (!bearerToken.isNullOrBlank()) builder.header("Authorization", "Bearer ${bearerToken.trim()}")
        return builder.build()
    }

    fun getOfficialNewsFeeds(): List<String> = ALLOWED_NEWS_FEEDS
}
