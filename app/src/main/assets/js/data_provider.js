(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HokshaDataProvider = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Twelve Data REST + WebSocket Data Provider.
   * Security policy:
   *  - NEVER persists API keys in browser storage.
   *  - NEVER logs API keys.
   *  - Prefers a secure server-side backend proxy URL (backend_proxy/server.py).
   *  - When no backend proxy or native bridge key is configured, returns explicit
   *    NO_BACKEND / NO_API_KEY errors without generating fake prices.
   */

  function parseTwelveDataTimeSeries(payload) {
    if (!payload || typeof payload !== 'object') {
      return { ok: false, error: 'INVALID_PAYLOAD', messageAr: 'استجابة فارغة أو غير صالحة من مزود الأسعار' };
    }
    if (payload.status === 'error' || payload.code) {
      const code = Number(payload.code) || 0;
      if (code === 429) {
        return { ok: false, error: 'RATE_LIMITED', messageAr: 'تم تجاوز حد طلبات Twelve Data (HTTP 429) — انتظر ثم أعد المحاولة' };
      }
      return {
        ok: false,
        error: 'PROVIDER_ERROR',
        messageAr: `خطأ من مزود البيانات (${code || 'error'}): ${payload.message || 'غير محدد'}`
      };
    }
    if (!Array.isArray(payload.values) || payload.values.length === 0) {
      return { ok: false, error: 'EMPTY_VALUES', messageAr: 'لم يرجع المزود شموعاً لهذا الرمز أو الإطار الزمني' };
    }

    // Twelve Data returns newest-first; sort oldest-first for indicator math
    const candles = payload.values
      .map((v) => ({
        time: v.datetime,
        open: Number(v.open),
        high: Number(v.high),
        low: Number(v.low),
        close: Number(v.close),
        volume: v.volume !== undefined ? Number(v.volume) : 0
      }))
      .filter((c) => Number.isFinite(c.open) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close))
      .reverse();

    return {
      ok: true,
      source: 'Twelve Data',
      symbol: payload.meta && payload.meta.symbol ? payload.meta.symbol : null,
      interval: payload.meta && payload.meta.interval ? payload.meta.interval : null,
      candles,
      lastUpdateIso: new Date().toISOString()
    };
  }

  function parseTwelveDataPrice(payload) {
    if (!payload || typeof payload !== 'object') {
      return { ok: false, error: 'INVALID_PAYLOAD', messageAr: 'استجابة سعر غير صالحة' };
    }
    if (payload.status === 'error' || payload.code) {
      const code = Number(payload.code) || 0;
      if (code === 429) {
        return { ok: false, error: 'RATE_LIMITED', messageAr: 'تم تجاوز حد طلبات Twelve Data (HTTP 429)' };
      }
      return { ok: false, error: 'PROVIDER_ERROR', messageAr: payload.message || 'خطأ من Twelve Data' };
    }
    const price = Number(payload.price);
    if (!Number.isFinite(price) || price <= 0) {
      return { ok: false, error: 'INVALID_PRICE', messageAr: 'لم يتضمن الرد سعراً رقمياً صالحاً' };
    }
    return {
      ok: true,
      source: 'Twelve Data REST',
      price,
      lastUpdateIso: new Date().toISOString()
    };
  }

  function isDataStale(lastUpdateIso, staleAfterMs, nowMs) {
    if (!lastUpdateIso) return true;
    const t = Date.parse(lastUpdateIso);
    if (!Number.isFinite(t)) return true;
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const maxAge = typeof staleAfterMs === 'number' ? staleAfterMs : 120000;
    return now - t > maxAge;
  }

  function createClient(config) {
    const cfg = config || {};
    let backendBaseUrl = typeof cfg.backendBaseUrl === 'string' ? cfg.backendBaseUrl.trim().replace(/\/+$/, '') : '';
    let ws = null;
    let status = 'DISCONNECTED';

    function setBackendUrl(url) {
      backendBaseUrl = typeof url === 'string' ? url.trim().replace(/\/+$/, '') : '';
    }

    function getBackendStatus() {
      return {
        configured: Boolean(backendBaseUrl),
        serverSideProtectionActive: Boolean(backendBaseUrl),
        noteAr: backendBaseUrl
          ? 'تم ضبط عنوان خادم وسيط (Backend Proxy)'
          : 'لا يوجد Backend فعلي متصل — حماية المفاتيح الخادمية غير مفعلة حالياً'
      };
    }

    async function fetchTimeSeries(symbol, interval, outputSize) {
      if (!backendBaseUrl) {
        return {
          ok: false,
          error: 'NO_BACKEND',
          messageAr: 'لا يوجد Backend Proxy مضبوط لجلب بيانات Twelve Data بأمان بدون كشف المفتاح'
        };
      }
      const url = `${backendBaseUrl}/api/twelvedata/time_series?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&outputsize=${encodeURIComponent(outputSize || 120)}`;
      try {
        const res = await fetch(url, { method: 'GET', headers: { Accept: 'application/json' } });
        if (res.status === 429) {
          return { ok: false, error: 'RATE_LIMITED', messageAr: 'تجاوز حد طلبات Twelve Data (429)' };
        }
        if (!res.ok) {
          return { ok: false, error: 'HTTP_ERROR', messageAr: `تعذر جلب الشموع (HTTP ${res.status})` };
        }
        const json = await res.json();
        return parseTwelveDataTimeSeries(json);
      } catch (_err) {
        return { ok: false, error: 'NETWORK_ERROR', messageAr: 'انقطع الاتصال بالشبكة أو تعذر الوصول إلى الخادم الوسيط' };
      }
    }

    async function fetchPrice(symbol) {
      if (!backendBaseUrl) {
        return {
          ok: false,
          error: 'NO_BACKEND',
          messageAr: 'لا يوجد Backend Proxy مضبوط لجلب السعر الفعلي'
        };
      }
      const url = `${backendBaseUrl}/api/twelvedata/price?symbol=${encodeURIComponent(symbol)}`;
      try {
        const res = await fetch(url, { method: 'GET', headers: { Accept: 'application/json' } });
        if (res.status === 429) {
          return { ok: false, error: 'RATE_LIMITED', messageAr: 'تجاوز حد طلبات Twelve Data (429)' };
        }
        if (!res.ok) {
          return { ok: false, error: 'HTTP_ERROR', messageAr: `تعذر جلب السعر (HTTP ${res.status})` };
        }
        const json = await res.json();
        return parseTwelveDataPrice(json);
      } catch (_err) {
        return { ok: false, error: 'NETWORK_ERROR', messageAr: 'فشل الاتصال بخدمة الأسعار' };
      }
    }

    function stopStream() {
      if (ws) {
        try { ws.close(); } catch (_) {}
        ws = null;
      }
      status = 'DISCONNECTED';
    }

    return {
      setBackendUrl,
      getBackendStatus,
      fetchPrice,
      fetchTimeSeries,
      stopStream,
      getStatus: () => status,
      parseTwelveDataPrice,
      parseTwelveDataTimeSeries,
      isDataStale
    };
  }

  return {
    createClient,
    parseTwelveDataPrice,
    parseTwelveDataTimeSeries,
    isDataStale
  };
});
