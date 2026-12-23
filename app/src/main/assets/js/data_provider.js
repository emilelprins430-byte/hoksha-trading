(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HokshaDataProvider = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function parseTimestamp(value) {
    if (typeof value === 'number' || (typeof value === 'string' && /^\d{10,13}$/.test(value.trim()))) {
      var numeric = Number(value);
      return numeric < 100000000000 ? numeric * 1000 : numeric;
    }
    var raw = String(value || '').trim();
    if (!raw) return NaN;
    var normalized = raw.replace(' ', 'T');
    if (!/(Z|[+\-]\d{2}:?\d{2})$/i.test(normalized)) normalized += 'Z';
    return Date.parse(normalized);
  }
  function parseError(payload) {
    var code = Number(payload && payload.code) || 0;
    if (code === 429) return { ok: false, error: 'RATE_LIMITED', messageAr: 'تم تجاوز حد طلبات مزود الأسعار (429).' };
    return { ok: false, error: 'PROVIDER_ERROR', messageAr: String((payload && payload.message) || 'استجابة غير صالحة من مزود البيانات.') };
  }
  function parseTwelveDataPrice(payload) {
    if (!payload || typeof payload !== 'object') return { ok: false, error: 'INVALID_PAYLOAD', messageAr: 'استجابة السعر غير صالحة.' };
    if (payload.status === 'error' || payload.code) return parseError(payload);
    var price = Number(payload.price);
    if (!Number.isFinite(price) || price <= 0) return { ok: false, error: 'INVALID_PRICE', messageAr: 'لم يرجع مزود البيانات سعراً صالحاً.' };
    var timestamp = payload.timestamp || payload.datetime || payload.last_update;
    var parsed = timestamp ? parseTimestamp(timestamp) : NaN;
    return {
      ok: true, source: 'Twelve Data', price: price,
      providerTimestamp: Number.isFinite(parsed) ? new Date(parsed).toISOString() : null,
      receivedAt: new Date().toISOString()
    };
  }
  function parseTwelveDataTimeSeries(payload) {
    if (!payload || typeof payload !== 'object') return { ok: false, error: 'INVALID_PAYLOAD', messageAr: 'استجابة الشموع غير صالحة.' };
    if (payload.status === 'error' || payload.code) return parseError(payload);
    if (!Array.isArray(payload.values) || payload.values.length === 0) return { ok: false, error: 'EMPTY_VALUES', messageAr: 'لا توجد شموع متاحة لهذا الرمز والإطار الزمني.' };
    var candles = payload.values.map(function (v) {
      return {
        time: String(v.datetime || ''), timestampMs: parseTimestamp(v.datetime), open: Number(v.open), high: Number(v.high),
        low: Number(v.low), close: Number(v.close), volume: v.volume == null ? 0 : Number(v.volume)
      };
    }).filter(function (c) {
      return c.time && Number.isFinite(c.timestampMs) && Number.isFinite(c.open) && Number.isFinite(c.high) &&
        Number.isFinite(c.low) && Number.isFinite(c.close) && c.open > 0 && c.close > 0 && c.high >= c.low &&
        c.high >= Math.max(c.open, c.close) && c.low <= Math.min(c.open, c.close);
    });
    candles.sort(function (a, b) { return a.timestampMs - b.timestampMs; });
    if (!candles.length) return { ok: false, error: 'INVALID_CANDLES', messageAr: 'كل الشموع المستلمة غير صالحة.' };
    var lastTime = candles[candles.length - 1].timestampMs;
    return {
      ok: true, source: 'Twelve Data', symbol: payload.meta && payload.meta.symbol ? payload.meta.symbol : null,
      interval: payload.meta && payload.meta.interval ? payload.meta.interval : null,
      candles: candles, lastUpdateIso: new Date(lastTime).toISOString(),
      receivedAt: new Date().toISOString()
    };
  }
  function isDataStale(lastUpdateIso, staleAfterMs, nowMs) {
    var timestamp = parseTimestamp(lastUpdateIso || '');
    if (!Number.isFinite(timestamp)) return true;
    var now = Number.isFinite(nowMs) ? nowMs : Date.now();
    var maxAge = Number.isFinite(staleAfterMs) ? staleAfterMs : 120000;
    var age = now - timestamp;
    return age < -60000 || age > maxAge;
  }
  function createClient(config) {
    var cfg = config || {};
    var backendBaseUrl = String(cfg.backendBaseUrl || '').trim().replace(/\/+$/, '');
    var appToken = String(cfg.adminToken || '').trim();
    var status = 'DISCONNECTED';
    function validBase() {
      try { return new URL(backendBaseUrl).protocol === 'https:'; } catch (_) { return false; }
    }
    function setBackendUrl(value) { backendBaseUrl = String(value || '').trim().replace(/\/+$/, ''); }
    function setAdminToken(value) { appToken = String(value || '').trim(); }
    function headers(extra) {
      var h = Object.assign({ Accept: 'application/json' }, extra || {});
      if (appToken) h.Authorization = 'Bearer ' + appToken;
      return h;
    }
    async function request(path, options) {
      if (!validBase()) return { ok: false, error: 'NO_BACKEND', messageAr: 'رابط Backend مفقود أو ليس HTTPS.' };
      var opts = options || {};
      try {
        var response = await fetch(backendBaseUrl + path, Object.assign({}, opts, { headers: headers(opts.headers || {}) }));
        var json = await response.json().catch(function () { return null; });
        if (response.status === 401 || response.status === 403) return { ok: false, error: 'UNAUTHORIZED', messageAr: 'رفض الخادم رمز وصول التطبيق.' };
        if (!response.ok) return { ok: false, error: (json && json.error) || 'HTTP_ERROR', messageAr: (json && (json.messageAr || json.message)) || ('خطأ HTTP ' + response.status) };
        status = 'CONNECTED';
        return { ok: true, data: json };
      } catch (_) {
        status = 'DISCONNECTED';
        return { ok: false, error: 'NETWORK_ERROR', messageAr: 'تعذر الوصول إلى Backend. تحقق من HTTPS وCORS والشبكة.' };
      }
    }
    async function getJson(path) { return request(path, { method: 'GET' }); }
    async function fetchPrice(symbol) {
      var result = await getJson('/api/twelvedata/price?symbol=' + encodeURIComponent(symbol));
      if (!result.ok) return result;
      var parsed = parseTwelveDataPrice(result.data);
      if (parsed.ok) status = 'CONNECTED';
      return parsed;
    }
    async function fetchTimeSeries(symbol, interval, outputSize) {
      var params = '?symbol=' + encodeURIComponent(symbol) + '&interval=' + encodeURIComponent(interval) + '&outputsize=' + encodeURIComponent(outputSize || 120);
      var result = await getJson('/api/twelvedata/time_series' + params);
      if (!result.ok) return result;
      var parsed = parseTwelveDataTimeSeries(result.data);
      if (parsed.ok) status = 'CONNECTED';
      return parsed;
    }
    function stopStream() { status = 'DISCONNECTED'; }
    return {
      setBackendUrl: setBackendUrl, setAdminToken: setAdminToken,
      request: request, authorizedRequest: request, getBackendStatus: function () {
        return { configured: validBase(), authenticated: !!appToken, noteAr: !validBase() ? 'Backend HTTPS غير مضبوط.' : (!appToken ? 'رمز وصول التطبيق غير مضبوط.' : 'إعداد الاتصال مكتمل.') };
      },
      fetchPrice: fetchPrice, fetchTimeSeries: fetchTimeSeries, stopStream: stopStream,
      getStatus: function () { return status; }, parseTwelveDataPrice: parseTwelveDataPrice,
      parseTwelveDataTimeSeries: parseTwelveDataTimeSeries, isDataStale: isDataStale
    };
  }
  return { createClient: createClient, parseTwelveDataPrice: parseTwelveDataPrice, parseTwelveDataTimeSeries: parseTwelveDataTimeSeries, isDataStale: isDataStale };
});
