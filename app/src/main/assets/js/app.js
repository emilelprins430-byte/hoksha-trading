(function () {
  'use strict';

  var markets = window.HokshaMarkets;
  var analysis = window.HokshaAnalysis;
  var risk = window.HokshaRisk;
  var paperModule = window.HokshaPaper;
  var provider = window.HokshaDataProvider;
  var newsModule = window.HokshaNews;
  var chart = window.HokshaChart;

  var state = {
    backendUrl: readSetting('hoksha_backend_url', ''),
    appToken: '',
    mt5Url: '',
    mt5Token: '',
    symbol: 'XAU/USD',
    mode: 'PAPER',
    price: null,
    priceReceivedAt: null,
    candlesByTf: { '5m': [], '15m': [], '1h': [], '4h': [] },
    staleByTf: { '5m': true, '15m': true, '1h': true, '4h': true },
    lastAnalysis: null,
    dataAvailable: false,
    dataStale: true,
    mt5Connected: false,
    mt5Account: null,
    liveToken: null,
    liveTokenExpiresAt: null,
    autoTimer: null,
    priceTimer: null,
    lastAutoBar: null,
    news: []
  };

  var account = paperModule ? paperModule.createPaperAccount({ initialBalance: 10000, dailyLossLimitPercent: 3 }) : null;
  var client = provider ? provider.createClient({ backendBaseUrl: state.backendUrl, adminToken: '' }) : null;
  var staleDefaults = { '5m': 720000, '15m': 2160000, '1h': 7200000, '4h': 28800000 };

  function el(id) { return document.getElementById(id); }
  function readSetting(key, fallback) {
    try { return window.localStorage.getItem(key) || fallback; } catch (_) { return fallback; }
  }
  function saveSetting(key, value) {
    try { window.localStorage.setItem(key, String(value)); } catch (_) {}
  }
  function text(id, value) {
    var node = el(id);
    if (node) node.textContent = value == null ? '' : String(value);
  }
  function inputValue(id, value) {
    var node = el(id);
    if (node) node.value = value == null ? '' : String(value);
  }
  function fmt(value, digits) {
    var n = Number(value);
    return Number.isFinite(n) ? n.toLocaleString(undefined, { minimumFractionDigits: digits == null ? 2 : digits, maximumFractionDigits: digits == null ? 2 : digits }) : '—';
  }
  function cleanHttps(value) {
    var raw = String(value || '').trim().replace(/\/+$/, '');
    try {
      var u = new URL(raw);
      return u.protocol === 'https:' ? raw : '';
    } catch (_) { return ''; }
  }
  function setConnection(ok, message) {
    var pill = el('connectionPill');
    if (pill) {
      pill.classList.toggle('live', !!ok);
      pill.classList.toggle('disconnected', !ok);
    }
    text('connectionText', ok ? 'متصل بمصدر البيانات' : 'غير متصل');
    var banner = el('dataAlertBanner');
    if (banner) {
      banner.textContent = message || (ok ? 'تم الاتصال بمصدر البيانات.' : 'لا توجد بيانات أسعار موثوقة.');
      banner.style.display = ok ? 'none' : 'block';
      banner.classList.toggle('ok', !!ok);
      banner.classList.toggle('danger', !ok);
    }
    text('serviceBackend', ok ? 'متصل — Twelve Data' : 'غير متصل');
  }
  function instrument() {
    return markets && markets.getInstrument ? markets.getInstrument(state.symbol) : null;
  }
  function intervalFor(tf) {
    var map = { '5m': '5min', '15m': '15min', '1h': '1h', '4h': '4h' };
    return map[tf];
  }
  function latestCandleTime(candles) {
    if (!Array.isArray(candles) || !candles.length) return null;
    var t = candles[candles.length - 1].time;
    var ms = Date.parse(t);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  function updateAnalysis() {
    if (!analysis || !analysis.analyzeMultiTimeframe) return;
    state.lastAnalysis = analysis.analyzeMultiTimeframe(state.candlesByTf, { staleByTf: state.staleByTf });
    var a = state.lastAnalysis;
    var inst = instrument();
    var digits = inst ? inst.priceDecimals : 2;
    var trendAr = a.trend === 'BULLISH' ? 'صاعد' : (a.trend === 'BEARISH' ? 'هابط' : 'عرضي / غير مؤكد');
    text('kpiTrend', trendAr);
    text('kpiSignal', a.signal || 'WAIT');
    text('kpiStrength', a.strength == null ? 'لا توجد قوة إشارة موثوقة' : ('قوة النموذج: ' + a.strength + '/100 — ليست احتمال ربح'));
    text('kpiMtfSummary', 'الأطر الصالحة: ' + (a.availableTimeframes || 0) + '/4');
    var details = [];
    ['5m', '15m', '1h', '4h'].forEach(function (tf) {
      var r = a.timeframes && a.timeframes[tf];
      if (!r) return;
      var status = r.dataStatus === 'OK' ? 'مكتمل' : r.dataStatus === 'STALE' ? 'قديم' : 'غير كافٍ';
      details.push(tf + ': ' + status + ' | ' + (r.signal || 'WAIT') + (r.strength == null ? '' : ' | ' + r.strength + '/100'));
    });
    text('analysisDetails', details.join('\n'));
    text('timeframeStatus', details.join('\n'));
    text('analysisSummaryBox', a.summaryAr || 'التحليل غير مكتمل.')
    var price = state.price;
    if (price != null) {
      inputValue('paperEntry', price);
      inputValue('riskEntry', price);
    }
  }
  function drawChart() {
    var canvas = el('priceChart');
    var candles = state.candlesByTf['15m'];
    if (!canvas || !chart || !chart.renderCandles) return;
    var closes = candles.map(function (c) { return c.close; });
    var overlays = closes.length ? {
      ema20: analysis.calcEMA(closes, 20),
      ema50: analysis.calcEMA(closes, 50)
    } : {};
    chart.renderCandles(canvas, candles, overlays);
  }
  async function syncMarketData() {
    if (!client || !state.backendUrl || !state.appToken) {
      state.dataAvailable = false;
      state.dataStale = true;
      setConnection(false, 'أدخل رابط Backend ورمز وصول التطبيق في الإعدادات. لا تضع مفاتيح مزود البيانات هنا.');
      updateAnalysis();
      return;
    }
    var inst = instrument();
    if (!inst) {
      setConnection(false, 'مواصفات الأداة المالية غير موجودة.');
      return;
    }
    var pricePromise = client.fetchPrice(inst.twelveDataSymbol || state.symbol);
    var tfKeys = ['5m', '15m', '1h', '4h'];
    var seriesPromises = tfKeys.map(function (tf) {
      return client.fetchTimeSeries(inst.twelveDataSymbol || state.symbol, intervalFor(tf), 120);
    });
    var priceResult = await pricePromise;
    if (priceResult && priceResult.ok) {
      state.price = priceResult.price;
      state.priceReceivedAt = priceResult.lastUpdateIso || new Date().toISOString();
      state.dataAvailable = true;
      text('kpiMarket', state.symbol);
      text('kpiMarketName', inst.displayName || state.symbol);
      text('kpiPrice', fmt(state.price, inst.priceDecimals));
      text('kpiLastUpdate', 'وقت استلام السعر: ' + new Date(state.priceReceivedAt).toLocaleTimeString());
    } else {
      state.dataAvailable = false;
      state.price = null;
      setConnection(false, priceResult && priceResult.messageAr ? priceResult.messageAr : 'تعذر جلب السعر.');
    }
    var seriesResults = await Promise.all(seriesPromises);
    var now = Date.now();
    tfKeys.forEach(function (tf, i) {
      var result = seriesResults[i];
      if (result && result.ok && Array.isArray(result.candles)) {
        state.candlesByTf[tf] = result.candles;
        var lastIso = result.lastUpdateIso || latestCandleTime(result.candles);
        var age = lastIso ? now - Date.parse(lastIso) : Infinity;
        var maxAge = Number(inst.staleAfterMs) || staleDefaults[tf];
        state.staleByTf[tf] = !Number.isFinite(age) || age < -60000 || age > Math.max(maxAge, staleDefaults[tf]);
      } else {
        state.candlesByTf[tf] = [];
        state.staleByTf[tf] = true;
      }
    });
    state.dataStale = state.staleByTf['15m'];
    if (priceResult && priceResult.ok && !state.dataStale) setConnection(true, 'الأسعار والشموع محدثة من Twelve Data.');
    else if (priceResult && priceResult.ok) setConnection(false, 'وصل السعر، لكن آخر شمعة 15m قديمة أو غير متاحة؛ الإشارات والتنفيذ محظوران.');
    drawChart();
    updateAnalysis();
    refreshPaperUi();
  }

  function renderPaperTrades() {
    if (!account) return;
    var status = account.getStatus(state.price == null ? {} : (function () { var o = {}; o[state.symbol] = state.price; return o; })());
    text('kpiPaperBalance', fmt(status.balance, 2) + ' USD');
    text('kpiPaperSub', 'Equity: ' + fmt(status.equity, 2) + ' | P/L عائم: ' + fmt(status.unrealizedPnL, 2));
    var open = status.openPositions || [];
    var openHtml = open.length ? '<table><thead><tr><th>الرمز</th><th>الاتجاه</th><th>الدخول</th><th>اللوت</th><th>العائم</th><th>إغلاق</th></tr></thead><tbody>' : '';
    open.forEach(function (p) {
      openHtml += '<tr><td>' + escapeHtml(p.symbol) + '</td><td>' + p.side + '</td><td>' + fmt(p.entryPrice) + '</td><td>' + fmt(p.lots, 2) + '</td><td>' + fmt(p.unrealizedPnL) + '</td><td><button class="btn secondary" data-close-paper="' + escapeHtml(p.id) + '" type="button">إغلاق</button></td></tr>';
    });
    text('paperPositions', open.length ? openHtml + '</tbody></table>' : 'لا توجد صفقات مفتوحة.');
    var closed = status.closedTrades || [];
    var historyHtml = closed.length ? '<table><thead><tr><th>الرمز</th><th>الاتجاه</th><th>الدخول</th><th>الخروج</th><th>النتيجة</th></tr></thead><tbody>' : '';
    closed.slice().reverse().forEach(function (p) { historyHtml += '<tr><td>' + escapeHtml(p.symbol) + '</td><td>' + p.side + '</td><td>' + fmt(p.entryPrice) + '</td><td>' + fmt(p.exitPrice) + '</td><td>' + fmt(p.pnl) + '</td></tr>'; });
    text('paperHistory', closed.length ? historyHtml + '</tbody></table>' : 'لا توجد صفقات مغلقة.');
  }
  function refreshPaperUi() { renderPaperTrades(); }
  function startPricePolling() {
    if (state.priceTimer) window.clearInterval(state.priceTimer);
    syncMarketData();
    state.priceTimer = window.setInterval(function () {
      if (document.visibilityState !== 'hidden') syncMarketData();
    }, 60000);
  }
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function openPaperTrade(side, entry, sl, tp, lots) {
    if (!account) return;
    if (!state.dataAvailable || state.dataStale || state.price == null) {
      text('paperStatus', 'تم المنع: يلزم سعر فعلي وبيانات حديثة.');
      return;
    }
    var inst = instrument();
    var entryNumber = Number(entry);
    var stopNumber = Number(sl);
    if (!Number.isFinite(entryNumber) || entryNumber <= 0 || !Number.isFinite(stopNumber) || stopNumber <= 0 ||
        (side === 'BUY' && stopNumber >= entryNumber) || (side === 'SELL' && stopNumber <= entryNumber)) {
      text('paperStatus', 'بيانات الدخول أو وقف الخسارة غير صالحة لاتجاه الصفقة.');
      return;
    }
    var targetNumber = tp === '' || tp == null ? null : Number(tp);
    if (targetNumber !== null && (!Number.isFinite(targetNumber) || targetNumber <= 0 ||
        (side === 'BUY' && targetNumber <= entryNumber) || (side === 'SELL' && targetNumber >= entryNumber))) {
      text('paperStatus', 'هدف جني الأرباح غير صالح لاتجاه الصفقة.');
      return false;
    }
    var result = account.openPaperTrade({
      dataAvailable: true, dataStale: false, symbol: state.symbol, side: side,
      entryPrice: entryNumber, lots: Number(lots), contractSize: inst.contractSize,
      stopLoss: stopNumber, takeProfit: targetNumber
    });
    text('paperStatus', result.ok ? 'تم فتح صفقة PAPER رقم ' + result.position.id : (result.reasonAr || result.error || 'تعذر فتح الصفقة.'));
    refreshPaperUi();
    return !!result.ok;
  }
  function closePaperTrade(id) {
    if (!account || state.price == null || state.dataStale) return;
    var result = account.closePaperTrade(id, state.price, { dataAvailable: true });
    text('paperStatus', result.ok ? 'أغلقت الصفقة. النتيجة: ' + fmt(result.trade.pnl) : (result.reasonAr || result.error));
    refreshPaperUi();
  }
  function runPaperTick() {
    if (!state.lastAnalysis || state.lastAnalysis.signal === 'WAIT' || state.dataStale || !state.dataAvailable || state.price == null) {
      text('autoBotStatusBox', 'لا توجد إشارة صالحة أو البيانات قديمة؛ لم يتم فتح صفقة.');
      return;
    }
    var bar = latestCandleTime(state.candlesByTf['15m']);
    if (!bar || bar === state.lastAutoBar) {
      text('autoBotStatusBox', 'لا توجد شمعة جديدة بإشارة مؤكدة.');
      return;
    }
    var tf = state.lastAnalysis.timeframes && state.lastAnalysis.timeframes['15m'];
    var atr = tf && tf.indicators ? tf.indicators.atr14 : null;
    if (!(Number.isFinite(atr) && atr > 0)) {
      text('autoBotStatusBox', 'لا توجد قيمة ATR صالحة لتحديد وقف الخسارة.');
      return;
    }
    var side = state.lastAnalysis.signal;
    var sl = side === 'BUY' ? state.price - atr * 1.5 : state.price + atr * 1.5;
    var tp = side === 'BUY' ? state.price + atr * 3 : state.price - atr * 3;
    var opened = openPaperTrade(side, state.price, sl, tp, 0.01);
    if (!opened) {
      text('autoBotStatusBox', 'تم رفض صفقة PAPER بواسطة ضوابط التحقق أو المخاطر.');
      return;
    }
    state.lastAutoBar = bar;
    text('autoBotStatusBox', 'تم فتح صفقة ' + side + ' على شمعة ' + bar + ' في PAPER فقط.');
    var log = el('autoBotLogsBox');
    if (log) log.textContent = new Date().toLocaleString() + ' | PAPER ' + side + ' | ' + fmt(state.price) + '\n' + log.textContent;
  }

  function extractOpenAiText(payload) {
    if (!payload || typeof payload !== 'object') return '';
    if (typeof payload.output_text === 'string' && payload.output_text.trim()) return payload.output_text.trim();
    var parts = [];
    (Array.isArray(payload.output) ? payload.output : []).forEach(function (item) {
      (Array.isArray(item.content) ? item.content : []).forEach(function (part) {
        if (part && typeof part.text === 'string' && part.text.trim()) parts.push(part.text.trim());
      });
    });
    return parts.join('\n\n');
  }
  async function runAiAnalysis() {
    if (!client || !state.appToken || !state.dataAvailable || state.dataStale || !state.lastAnalysis) {
      text('aiAnalysisOutput', 'يلزم الاتصال الآمن وتوفر سعر وبيانات شموع حديثة قبل طلب التحليل.');
      return;
    }
    var snapshot = {
      symbol: state.symbol,
      price: state.price,
      price_received_at: state.priceReceivedAt,
      price_source: 'Twelve Data through authenticated backend',
      multi_timeframe_analysis: state.lastAnalysis,
      recent_confirmed_headlines: state.news.slice(0, 10).map(function (item) {
        return { source: item.source, title: item.title || item.confirmedHeadline, publishedAt: item.publishedAt, url: item.url };
      })
    };
    text('aiAnalysisOutput', 'جارٍ إرسال بيانات السوق إلى OpenAI عبر الخادم الآمن...');
    var response = await client.request('/api/openai/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'أنت محلل أسواق محترف. حلّل لقطة البيانات التالية باللغة العربية. لا تخترع أسعاراً أو أخباراً أو أحداثاً. ميّز بين البيانات المؤكدة والاستنتاج. اذكر توافق الأطر الزمنية ومؤشرات الزخم والتقلب ومخاطر الأخبار، واشرح ما الذي ينقص قبل قرار تداول. لا تعتبر قوة الإشارة احتمال نجاح، ولا تنشئ أوامر أو تنفذ صفقات. إذا كانت البيانات جزئية فقل ذلك بوضوح. البيانات: ' + JSON.stringify(snapshot) })
    });
    if (!response.ok) {
      text('aiAnalysisOutput', response.messageAr || response.error || 'تعذر الحصول على تحليل OpenAI.');
      return;
    }
    var output = response.data && response.data.data ? response.data.data : response.data;
    var answer = extractOpenAiText(output);
    text('aiAnalysisOutput', answer || 'وصل رد OpenAI لكن لم أجد نصاً قابلاً للعرض في الاستجابة.');
  }

  function calculateRisk() {
    if (!risk || !state.dataAvailable || state.dataStale) {
      text('riskOutput', 'يلزم توفر بيانات سوق حديثة قبل اعتماد الحساب.');
      return;
    }
    var inst = instrument();
    var fxRaw = el('riskFxRate').value.trim();
    var accountCurrency = el('riskCurrency').value;
    var params = {
      instrument: inst, dataAvailable: true, dataStale: false,
      accountBalance: Number(el('riskBalance').value), riskPercent: Number(el('riskPct').value),
      side: el('riskSide').value, entryPrice: Number(el('riskEntry').value),
      stopLoss: Number(el('riskStop').value), takeProfit: el('riskTarget').value,
      accountCurrency: accountCurrency,
      quoteToAccountRate: fxRaw === '' ? null : Number(fxRaw),
      dailyLossLimitPercent: 3, dailyRealizedPnL: 0,
      brokerLeverage: null
    };
    var result = risk.calculatePosition(params);
    if (!result.allowed) {
      text('riskOutput', result.reasonAr || 'الحساب غير صالح.');
      return;
    }
    var lines = [
      'الاتجاه: ' + result.side,
      'حجم اللوت المقترح: ' + result.recommendedLots,
      'مبلغ المخاطرة: ' + fmt(result.riskAmount) + ' ' + accountCurrency,
      'مسافة وقف الخسارة: ' + fmt(result.stopDistancePrice, 4),
      'العائد إلى المخاطرة: ' + (result.riskReward == null ? 'غير محدد' : '1 : ' + fmt(result.riskReward, 2)),
      'الهامش: ' + (result.estimatedMargin == null ? 'غير متاح دون مواصفات الوسيط' : fmt(result.estimatedMargin)),
      result.marginNoteAr || ''
    ];
    text('riskOutput', lines.join('\n'));
  }

  function showNews(items, status) {
    state.news = Array.isArray(items) ? items : [];
    text('newsStatus', status || ('الأخبار المستلمة: ' + state.news.length));
    var box = el('newsList');
    if (!box) return;
    if (!state.news.length) { box.textContent = 'لا توجد أخبار متاحة حالياً من المصادر المتصلة.'; return; }
    box.innerHTML = state.news.map(function (item) {
      var classified = newsModule.classifyItem(item);
      var title = escapeHtml(classified.confirmedHeadline || 'خبر بلا عنوان');
      var source = escapeHtml(classified.source || 'مصدر غير محدد');
      var date = escapeHtml(classified.publishedAt || 'تاريخ النشر غير متاح');
      var tags = escapeHtml((classified.tags || []).join('، '));
      var impact = escapeHtml(classified.impact || 'LOW');
      var note = escapeHtml(classified.analyticalNote || '');
      var url = classified.url && /^https:\/\//i.test(classified.url) ? classified.url : '';
      return '<article class="card"><strong>' + title + '</strong><div class="kpi-sub">' + source + ' · ' + date + ' · أثر تصنيفي: ' + impact + '</div><div class="kpi-sub">' + tags + '</div><p class="kpi-sub">' + note + '</p>' + (url ? '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener">فتح المصدر</a>' : '') + '</article>';
    }).join('');
  }
  window.onNativeNewsResult = function (items, status) { showNews(items, status); };

  function mt5Call(method, args) {
    if (!window.HokshaNative || typeof window.HokshaNative[method] !== 'function') {
      text('mt5Status', 'جسر Android الأصلي غير متاح في هذه البيئة.');
      return false;
    }
    window.HokshaNative[method].apply(window.HokshaNative, args);
    return true;
  }
  function mt5SettingsValid() {
    state.mt5Url = cleanHttps(el('mt5UrlInput').value);
    state.mt5Token = el('mt5TokenInput').value.trim();
    if (!state.mt5Url || !state.mt5Token) {
      text('mt5Status', 'أدخل رابط HTTPS ورمز الجسر.');
      return false;
    }
    return true;
  }
  function connectMt5() {
    if (!mt5SettingsValid()) return;
    text('mt5Status', 'جارٍ فحص الجسر والحساب...');
    mt5Call('mt5Account', [state.mt5Url, state.mt5Token]);
  }
  window.onMT5Result = function (result) {
    if (!result || typeof result !== 'object') return;
    if (result.action === 'arm_live') {
      if (result.ok && result.confirmation_token) {
        state.liveToken = result.confirmation_token;
        state.liveTokenExpiresAt = Date.now() + 60000;
        state.mode = 'LIVE';
        updateModeUi();
        text('liveModalError', 'تم تسليح LIVE خادمياً لمدة 60 ثانية ولأمر واحد فقط.');
        el('liveConfirmModal').style.display = 'none';
        addLog('تم تسليح LIVE من الخادم.');
      } else {
        text('liveModalError', result.message_ar || result.error || 'رفض الخادم تسليح LIVE.');
      }
      return;
    }
    if (result.action === 'account') {
      state.mt5Account = result.ok ? result : null;
      state.mt5Connected = !!result.ok;
      text('mt5Status', result.ok ? 'تم الاتصال بحساب MT5.' : (result.message_ar || result.error || 'فشل الاتصال.'));
      text('mt5Account', result.ok ? ('الحساب: ' + result.trade_mode + ' | الرصيد: ' + fmt(result.balance) + ' ' + (result.currency || '') + ' | الخادم: ' + (result.server || '')) : 'لم يتم التحقق من الحساب.');
      text('serviceMt5', result.ok ? ('متصل — ' + result.trade_mode) : 'غير متصل');
      return;
    }
    if (result.action === 'health') {
      text('mt5Status', result.ok ? 'الجسر يعمل. تحقق من الحساب قبل الإرسال.' : (result.message_ar || result.error));
      return;
    }
    if (result.action === 'order') {
      state.liveToken = null;
      state.liveTokenExpiresAt = null;
      state.mode = 'PAPER';
      updateModeUi();
      text('mt5Output', result.ok && result.executed ? ('تم تنفيذ الأمر. رقم التذكرة: ' + (result.order || 'غير متاح')) : (result.message_ar || result.error || 'لم يؤكد الوسيط تنفيذ الأمر.'));
      if (result.executed) addLog('MT5 order: ' + result.account_mode + ' ' + result.order);
      connectMt5();
    }
  };
  function requestLiveArm() {
    if (!mt5SettingsValid()) return;
    if (!state.mt5Account || state.mt5Account.trade_mode !== 'LIVE' ||
        state.mt5Account.trade_allowed !== true || state.mt5Account.trade_expert !== true) {
      text('liveModalError', 'لم يؤكد الخادم أن الحساب REAL وأن التداول الآلي مسموح.');
      return;
    }
    var payload = {
      phrase: String(el('livePhraseInput').value || '').trim().toUpperCase(),
      risk_acknowledged: !!el('chkRiskAck').checked,
      safety_checklist_passed: !!el('chkSafetyAck').checked
    };
    if (payload.phrase !== 'LIVE' || !payload.risk_acknowledged || !payload.safety_checklist_passed) {
      text('liveModalError', 'أكمل التأكيدين واكتب LIVE.');
      return;
    }
    text('liveModalError', 'يرسل طلب التسليح إلى خادم MT5 للتحقق.');
    mt5Call('mt5ArmLive', [state.mt5Url, state.mt5Token, JSON.stringify(payload)]);
  }
  function sendMt5Order() {
    if (!mt5SettingsValid()) return;
    var requestedMode = el('mt5AccountMode').value;
    var side = el('mt5Side').value;
    var lots = Number(el('mt5Lots').value);
    var sl = Number(el('mt5Sl').value);
    var tpRaw = el('mt5Tp').value.trim();
    var tp = tpRaw === '' ? 0 : Number(tpRaw);
    if (!Number.isFinite(lots) || lots <= 0 || !Number.isFinite(sl) || sl <= 0 || (tpRaw !== '' && (!Number.isFinite(tp) || tp <= 0))) {
      text('mt5Output', 'أدخل لوتاً صحيحاً ووقف خسارة صالحاً، والهدف اختياري.');
      return;
    }
    if (!state.mt5Account || state.mt5Account.trade_mode !== requestedMode ||
        state.mt5Account.trade_allowed !== true || state.mt5Account.trade_expert !== true) {
      text('mt5Output', 'نوع الحساب أو صلاحيات التداول الفعلية لا تطابق الطلب. أعد فحص الاتصال.');
      return;
    }
    var payload = { symbol: state.symbol.replace('/', ''), side: side, volume: lots, stop_loss: sl, take_profit: tp, account_mode: requestedMode };
    if (requestedMode === 'LIVE') {
      if (!state.liveToken || !state.liveTokenExpiresAt || Date.now() > state.liveTokenExpiresAt) {
        text('mt5Output', 'انتهت موافقة LIVE أو لم تُمنح. اطلب تسليحاً جديداً.');
        state.liveToken = null;
        return;
      }
      payload.user_explicit_live_approval = true;
      payload.safety_tests_passed = true;
      payload.confirmation_token = state.liveToken;
    }
    text('mt5Output', 'جارٍ إرسال الأمر إلى الجسر للتحقق...');
    mt5Call('mt5Order', [state.mt5Url, state.mt5Token, JSON.stringify(payload)]);
  }

  function addLog(message) {
    var node = el('autoBotLogsBox');
    if (node) node.textContent = new Date().toLocaleString() + ' | ' + message + '\n' + node.textContent;
  }
  function updateModeUi() {
    var live = state.mode === 'LIVE';
    text('activeModeBadge', live ? 'الوضع الحالي: LIVE — مسلح بأمر خادمي' : 'الوضع الحالي: PAPER — آمن');
    text('serviceLive', live ? 'مسلح مؤقتاً — موافقة لأمر واحد' : 'مغلق');
    var demo = el('modeDemoBtn');
    var liveBtn = el('modeLiveBtn');
    if (demo) demo.classList.toggle('active', !live);
    if (liveBtn) liveBtn.classList.toggle('active', live);
  }
  function startAutoBot() {
    stopAutoBot();
    var interval = Math.max(30000, Number(el('autoBotIntervalSelect').value) || 300000);
    state.autoTimer = window.setInterval(runPaperTick, interval);
    text('serviceAutoBot', 'يعمل في PAPER فقط');
    text('autoBotStatusBox', 'البوت يعمل في PAPER فقط؛ لا يرسل أوامر LIVE آلياً.');
    runPaperTick();
  }
  function stopAutoBot() {
    if (state.autoTimer) window.clearInterval(state.autoTimer);
    state.autoTimer = null;
    text('serviceAutoBot', 'متوقف');
    text('autoBotStatusBox', 'البوت متوقف.');
  }

  function bindEvents() {
    Array.prototype.forEach.call(document.querySelectorAll('.nav-btn[data-tab]'), function (button) {
      button.addEventListener('click', function () {
        Array.prototype.forEach.call(document.querySelectorAll('.nav-btn'), function (b) { b.classList.remove('active'); });
        Array.prototype.forEach.call(document.querySelectorAll('.tab-panel'), function (p) { p.classList.remove('active'); });
        button.classList.add('active');
        var panel = el('tab-' + button.getAttribute('data-tab'));
        if (panel) panel.classList.add('active');
      });
    });
    el('symbolSelect').addEventListener('change', function () {
      state.symbol = el('symbolSelect').value;
      state.candlesByTf = { '5m': [], '15m': [], '1h': [], '4h': [] };
      state.staleByTf = { '5m': true, '15m': true, '1h': true, '4h': true };
      syncMarketData();
    });
    el('refreshBtn').addEventListener('click', syncMarketData);
    el('applyBackendBtn').addEventListener('click', function () {
      var url = cleanHttps(el('backendUrlInput').value);
      var token = el('appAccessTokenInput').value.trim();
      if (!url || !token) { text('settingsStatusMsg', 'رابط HTTPS ورمز وصول التطبيق مطلوبان.'); return; }
      state.backendUrl = url;
      state.appToken = token;
      client.setBackendUrl(url);
      client.setAdminToken(token);
      saveSetting('hoksha_backend_url', url);
      text('settingsStatusMsg', 'تم ضبط الرابط والرمز في الذاكرة لهذه الجلسة.');
      startPricePolling();
    });
    el('clearTokenBtn').addEventListener('click', function () {
      state.appToken = '';
      state.mt5Token = '';
      stopAutoBot();
      state.liveToken = null;
      if (client) client.setAdminToken('');
      el('appAccessTokenInput').value = '';
      el('mt5TokenInput').value = '';
      text('settingsStatusMsg', 'تم مسح الرموز من ذاكرة الجلسة.');
    });
    el('languageSelect').addEventListener('change', function () {
      document.documentElement.lang = el('languageSelect').value;
      document.documentElement.dir = el('languageSelect').value === 'ar' ? 'rtl' : 'ltr';
      saveSetting('hoksha_lang', el('languageSelect').value);
    });
    el('paperOpenBtn').addEventListener('click', function () {
      openPaperTrade(el('paperSide').value, el('paperEntry').value, el('paperSl').value, el('paperTp').value, el('paperLots').value);
    });
    el('paperRefreshBtn').addEventListener('click', refreshPaperUi);
    el('paperPositions').addEventListener('click', function (event) {
      var id = event.target && event.target.getAttribute('data-close-paper');
      if (id) closePaperTrade(id);
    });
    el('calcRiskBtn').addEventListener('click', calculateRisk);
    el('aiAnalysisBtn').addEventListener('click', runAiAnalysis);
    el('startAutoBotBtn').addEventListener('click', startAutoBot);
    el('stopAutoBotBtn').addEventListener('click', stopAutoBot);
    el('tickNowBtn').addEventListener('click', runPaperTick);
    el('mt5ConnectBtn').addEventListener('click', connectMt5);
    el('mt5ExecBtn').addEventListener('click', sendMt5Order);
    el('refreshNewsBtn').addEventListener('click', function () {
      if (window.HokshaNative && typeof window.HokshaNative.fetchOfficialNews === 'function') {
        text('newsStatus', 'جارٍ جلب الأخبار من Fed وBLS وBEA...');
        window.HokshaNative.fetchOfficialNews();
      } else {
        text('newsStatus', 'جلب RSS الرسمي متاح داخل تطبيق Android.');
      }
    });
    el('modeDemoBtn').addEventListener('click', function () {
      state.mode = 'PAPER';
      state.liveToken = null;
      state.liveTokenExpiresAt = null;
      updateModeUi();
    });
    el('modeLiveBtn').addEventListener('click', function () {
      if (!state.mt5Account) connectMt5();
      el('liveConfirmModal').style.display = 'flex';
    });
    el('cancelLiveModalBtn').addEventListener('click', function () {
      el('liveConfirmModal').style.display = 'none';
      text('liveModalError', '');
    });
    el('confirmLiveModalBtn').addEventListener('click', requestLiveArm);
  }

  function init() {
    if (!markets || !analysis || !risk || !paperModule || !provider || !newsModule || !chart) {
      setConnection(false, 'تعذر تحميل إحدى وحدات التطبيق. تحقق من أسماء ملفات JavaScript وترتيب تحميلها.');
      return;
    }
    el('backendUrlInput').value = state.backendUrl;
    el('languageSelect').value = readSetting('hoksha_lang', 'ar');
    document.documentElement.lang = el('languageSelect').value;
    document.documentElement.dir = el('languageSelect').value === 'ar' ? 'rtl' : 'ltr';
    el('symbolSelect').value = state.symbol;
    text('newsSources', newsModule.TRACKED_SOURCES.map(function (s) { return s.name + ' — ' + s.url; }).join('\n'));
    bindEvents();
    updateModeUi();
    refreshPaperUi();
    text('settingsStatusMsg', 'التطبيق يعمل محلياً. اضبط Backend لجلب الأسعار.');
    if (state.backendUrl && state.appToken) startPricePolling();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}());
