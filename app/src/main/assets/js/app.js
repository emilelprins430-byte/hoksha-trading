(function () {
  'use strict';

  var DEFAULT_URL = 'https://vercel.app';
  var STORAGE_URL_KEY = 'hoksha_url_v3';
  var STORAGE_TOKEN_KEY = 'hoksha_admin_token_v3';
  var STORAGE_LANG_KEY = 'hoksha_lang_v3';

  var markets = window.HokshaMarkets;
  var analysis = window.HokshaAnalysis;
  var riskMod = window.HokshaRisk;
  var paperMod = window.HokshaPaper;
  var providerMod = window.HokshaDataProvider;
  var chartMod = window.HokshaChart;

  function cleanUrl(u) {
    return String(u || '').trim().replace(/\/+$/, '');
  }

  function getSaved(key, fallback) {
    try { return window.localStorage.getItem(key) || fallback; } catch (_) { return fallback; }
  }

  function setSaved(key, val) {
    try { window.localStorage.setItem(key, val); } catch (_) {}
  }

  var state = {
    serverUrl: cleanUrl(getSaved(STORAGE_URL_KEY, DEFAULT_URL)),
    adminToken: getSaved(STORAGE_TOKEN_KEY, '').trim(),
    lang: getSaved(STORAGE_LANG_KEY, 'ar'),
    symbol: 'XAU/USD',
    mode: 'DEMO',
    liveUnlocked: false,
    autoBotRunning: false,
    autoBotTimer: null,
    pollTimer: null,
    lastPrice: null,
    candles: [],
    paperBalance: 10000.00
  };

  var dataClient = providerMod.createClient({
    backendBaseUrl: state.serverUrl,
    adminToken: state.adminToken
  });

  function el(id) { return document.getElementById(id); }

  function setConnectionStatus(ok, message) {
    var pill = el('connectionPill');
    var txt = el('connectionText');
    var banner = el('dataAlertBanner');
    var srvCell = el('serviceBackend');

    if (txt) txt.textContent = ok ? 'متصل بالسيرفر' : 'غير متصل';
    if (pill) {
      pill.classList.toggle('connected', Boolean(ok));
      pill.classList.toggle('disconnected', !ok);
    }
    if (banner) {
      banner.textContent = message;
      banner.style.display = ok ? 'none' : 'block';
    }
    if (srvCell) {
      srvCell.textContent = ok ? 'متصل (Vercel v2.1)' : message;
      srvCell.style.color = ok ? 'var(--green, #10b981)' : 'var(--red, #ef4444)';
    }
  }

  function drawSimpleChart(canvas, candles) {
    if (!canvas || !candles || candles.length < 2) return;
    if (chartMod && typeof chartMod.renderCandles === 'function') {
      chartMod.renderCandles(canvas, candles);
      return;
    }
    var ctx = canvas.getContext('2d');
    var w = canvas.width;
    var h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    var closes = candles.map(function (c) { return c.close; });
    var min = Math.min.apply(null, closes);
    var max = Math.max.apply(null, closes);
    var range = (max - min) || 1;

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    closes.forEach(function (val, idx) {
      var x = (idx / (closes.length - 1)) * (w - 20) + 10;
      var y = h - 15 - ((val - min) / range) * (h - 30);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  function computeIndicators(candles) {
    if (!candles || candles.length < 25) return null;
    var closes = candles.map(function (c) { return c.close; });
    function ema(arr, p) {
      var k = 2 / (p + 1);
      var e = arr.slice(0, p).reduce(function (a, b) { return a + b; }, 0) / p;
      for (var i = p; i < arr.length; i++) e = arr[i] * k + e * (1 - k);
      return e;
    }
    var ema9 = ema(closes, 9);
    var ema21 = ema(closes, 21);
    var prev9 = ema(closes.slice(0, -1), 9);
    var prev21 = ema(closes.slice(0, -1), 21);

    var signal = 'WAIT';
    if (prev9 <= prev21 && ema9 > ema21) signal = 'BUY';
    else if (prev9 >= prev21 && ema9 < ema21) signal = 'SELL';

    return {
      ema9: ema9,
      ema21: ema21,
      trend: ema9 > ema21 ? 'صاعد (Bullish)' : 'هابط (Bearish)',
      signal: signal
    };
  }

  async function refreshMarketData() {
    if (!state.serverUrl) {
      setConnectionStatus(false, 'يرجى ضبط رابط سيرفر Vercel في الإعدادات.');
      return;
    }
    if (!state.adminToken) {
      setConnectionStatus(false, 'يرجى إدخال ADMIN_TOKEN في تبويب الإعدادات لتفعيل جلب الأسعار.');
      return;
    }

    var priceRes = await dataClient.fetchPrice(state.symbol);
    if (!priceRes.ok) {
      setConnectionStatus(false, priceRes.messageAr);
      return;
    }

    state.lastPrice = priceRes.price;
    setConnectionStatus(true, 'متصل بنجاح');

    var decimals = state.symbol.indexOf('JPY') !== -1 ? 3 :
      (state.symbol.indexOf('EUR') !== -1 || state.symbol.indexOf('GBP') !== -1 ? 5 : 2);

    if (el('kpiMarket')) el('kpiMarket').textContent = state.symbol;
    if (el('kpiPrice')) el('kpiPrice').textContent = state.lastPrice.toFixed(decimals);
    if (el('kpiLastUpdate')) el('kpiLastUpdate').textContent = 'آخر تحديث: ' + new Date().toLocaleTimeString();

    var tsRes = await dataClient.fetchTimeSeries(state.symbol, '15min', 120);
    if (tsRes.ok && Array.isArray(tsRes.candles)) {
      state.candles = tsRes.candles;
      drawSimpleChart(el('priceChart'), state.candles);

      var ind = computeIndicators(state.candles);
      if (ind) {
        if (el('kpiTrend')) el('kpiTrend').textContent = ind.trend;
        if (el('kpiMtfSummary')) el('kpiMtfSummary').textContent = 'EMA9: ' + ind.ema9.toFixed(decimals) + ' | EMA21: ' + ind.ema21.toFixed(decimals);
        if (el('kpiSignal')) {
          el('kpiSignal').textContent = ind.signal;
          el('kpiSignal').style.color = ind.signal === 'BUY' ? '#10b981' : (ind.signal === 'SELL' ? '#ef4444' : '#f59e0b');
        }
        if (el('analysisSummaryBox')) {
          el('analysisSummaryBox').textContent =
            'الرمز: ' + state.symbol + ' | الاتجاه: ' + ind.trend +
            ' | EMA 9: ' + ind.ema9.toFixed(decimals) +
            ' | EMA 21: ' + ind.ema21.toFixed(decimals) +
            ' | الإشارة: ' + ind.signal;
        }
      }
    }
  }

  async function runBotTick() {
    var res = await dataClient.authorizedRequest('/api/auto-trade/tick', { method: 'POST' });
    var statusBox = el('autoBotStatusBox');
    var logsBox = el('autoBotLogsBox');

    if (!res.ok) {
      if (statusBox) statusBox.textContent = 'خطأ: ' + res.messageAr;
      return;
    }
    var d = res.data;
    if (d && d.state && Array.isArray(d.state.logs) && logsBox) {
      logsBox.textContent = d.state.logs.join('\n') || 'لا توجد سجلات بعد.';
    }
    if (statusBox) {
      statusBox.textContent = 'آخر فحص: ' + d.symbol + ' @ ' + d.price + ' | الإشارة: ' + d.signal;
    }
  }

  function bindEvents() {
    // التنقل بين التبويبات
    document.querySelectorAll('.nav-btn[data-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var tab = btn.getAttribute('data-tab');
        document.querySelectorAll('.nav-btn').forEach(function (b) { b.classList.remove('active'); });
        document.querySelectorAll('.tab-panel').forEach(function (p) { p.classList.remove('active'); });
        btn.classList.add('active');
        var target = el('tab-' + tab);
        if (target) target.classList.add('active');
      });
    });

    // تغيير السوق
    var symSel = el('symbolSelect');
    if (symSel) {
      symSel.addEventListener('change', function () {
        state.symbol = symSel.value;
        refreshMarketData();
      });
    }

    // أزرار أوضاع التداول (DEMO / DUAL / LIVE)
    var demoBtn = el('modeDemoBtn');
    var dualBtn = el('modeDualBtn');
    var liveBtn = el('modeLiveBtn');
    var badge = el('activeModeBadge');
    var liveCell = el('serviceLive');

    function setMode(m) {
      state.mode = m;
      if (badge) {
        badge.textContent = m === 'DEMO' ? 'الوضع الحالي: DEMO (آمن)' :
          (m === 'DUAL' ? 'الوضع الحالي: DUAL (تجريبي + حقيقي)' : 'الوضع الحالي: LIVE (حقيقي)');
      }
      if (liveCell) liveCell.textContent = m === 'DEMO' ? 'مغلق (DEMO)' : 'مفعل (' + m + ')';
    }

    if (demoBtn) demoBtn.addEventListener('click', function () { setMode('DEMO'); });
    if (dualBtn) dualBtn.addEventListener('click', function () {
      if (!state.liveUnlocked) { el('liveConfirmModal').style.display = 'flex'; return; }
      setMode('DUAL');
    });
    if (liveBtn) liveBtn.addEventListener('click', function () {
      if (!state.liveUnlocked) { el('liveConfirmModal').style.display = 'flex'; return; }
      setMode('LIVE');
    });

    // نافذة تأكيد LIVE
    if (el('confirmLiveModalBtn')) {
      el('confirmLiveModalBtn').addEventListener('click', function () {
        var ack = el('chkRiskAck') && el('chkRiskAck').checked;
        var phrase = (el('livePhraseInput') && el('livePhraseInput').value || '').trim().toUpperCase();
        if (!ack || phrase !== 'LIVE') {
          if (el('liveModalError')) el('liveModalError').textContent = 'يجب الموافقة على المخاطر وكتابة كلمة LIVE بدقة.';
          return;
        }
        state.liveUnlocked = true;
        el('liveConfirmModal').style.display = 'none';
        setMode('LIVE');
      });
    }
    if (el('cancelLiveModalBtn')) {
      el('cancelLiveModalBtn').addEventListener('click', function () {
        el('liveConfirmModal').style.display = 'none';
      });
    }

    // أزرار البوت الآلي
    if (el('startAutoBotBtn')) {
      el('startAutoBotBtn').addEventListener('click', async function () {
        var botMode = el('autoBotModeSelect') ? el('autoBotModeSelect').value : 'DEMO_ONLY';
        var botInterval = el('autoBotIntervalSelect') ? el('autoBotIntervalSelect').value : '15min';
        var botRisk = parseFloat(el('autoBotRiskInput') ? el('autoBotRiskInput').value : '1.0') || 1.0;

        if ((botMode === 'LIVE_ONLY' || botMode === 'DUAL') && !state.liveUnlocked) {
          el('liveConfirmModal').style.display = 'flex';
          return;
        }

        var cfgRes = await dataClient.authorizedRequest('/api/auto-trade/config', {
          method: 'POST',
          body: JSON.stringify({
            enabled: true,
            mode: botMode,
            symbol: state.symbol,
            interval: botInterval,
            risk_percent: botRisk,
