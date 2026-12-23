(function () {
  'use strict';

  var markets = window.HokshaMarkets;
  var analysis = window.HokshaAnalysis;
  var risk = window.HokshaRisk;
  var paperMod = window.HokshaPaper;
  var providerMod = window.HokshaDataProvider;
  var newsMod = window.HokshaNews;
  var chartMod = window.HokshaChart;

  var DEFAULT_BACKEND_URL = 'https://vercel.app';

  var I18N = {
    ar: {
      dir: 'rtl',
      version_sub: 'الإصدار 2.1.0 · التداول الآلي والمزدوج',
      disconnected: 'غير متصل بمصدر الأسعار',
      nav_dashboard: 'لوحة التحكم',
      nav_autobot: 'التداول الآلي',
      nav_mt5: 'منصة MT5',
      nav_analysis: 'التحليل الفني',
      nav_news: 'الأخبار',
      nav_risk: 'المخاطر',
      nav_audit: 'السجل',
      nav_settings: 'الإعدادات',
      market_label: 'السوق:',
      kpi_market: 'السوق والرمز المختار',
      kpi_price: 'السعر الفعلي وآخر تحديث',
      kpi_trend: 'اتجاه السوق',
      kpi_signal: 'آخر إشارة تداول / القوة',
      chart_title: 'الرسم البياني (15m) مع EMA 20 / EMA 50',
      paper_title: 'الحساب التجريبي (Paper Trading)',
      services_title: 'حالة الأخبار والخدمات',
      autobot_title: 'محرك التداول الآلي المزدوج (DEMO + LIVE)',
      settings_lang_title: 'اللغة والتخصيص (Language & Preferences)'
    },
    en: {
      dir: 'ltr',
      version_sub: 'v2.1.0 · Auto & Dual Trading Terminal',
      disconnected: 'Disconnected from Price Feed',
      nav_dashboard: 'Dashboard',
      nav_autobot: 'Auto-Bot',
      nav_mt5: 'MT5 Terminal',
      nav_analysis: 'Analysis',
      nav_news: 'News',
      nav_risk: 'Risk',
      nav_audit: 'Audit Log',
      nav_settings: 'Settings',
      market_label: 'Market:',
      kpi_market: 'Selected Market',
      kpi_price: 'Live Price & Update',
      kpi_trend: 'Market Trend',
      kpi_signal: 'Signal / Strength',
      chart_title: '15m Price Chart with EMA 20 / EMA 50',
      paper_title: 'Paper Trading Account (DEMO)',
      services_title: 'Services & News Status',
      autobot_title: 'Dual Auto-Trading Engine (DEMO + LIVE)',
      settings_lang_title: 'Language & Preferences'
    },
    fr: {
      dir: 'ltr',
      version_sub: 'v2.1.0 · Trading Automatique & Double',
      disconnected: 'Déconnecté du flux de prix',
      nav_dashboard: 'Tableau',
      nav_autobot: 'Bot Auto',
      nav_mt5: 'Terminal MT5',
      nav_analysis: 'Analyse',
      nav_news: 'Actualités',
      nav_risk: 'Risque',
      nav_audit: 'Journal',
      nav_settings: 'Paramètres',
      market_label: 'Marché:',
      kpi_market: 'Marché Sélectionné',
      kpi_price: 'Prix en Direct',
      kpi_trend: 'Tendance du Marché',
      kpi_signal: 'Signal / Force',
      chart_title: 'Graphique 15m avec EMA 20 / EMA 50',
      paper_title: 'Compte Démo (Paper Trading)',
      services_title: 'État des Services',
      autobot_title: 'Moteur de Trading Automatique (DEMO + LIVE)',
      settings_lang_title: 'Langue et Préférences'
    },
    es: {
      dir: 'ltr',
      version_sub: 'v2.1.0 · Trading Automático y Dual',
      disconnected: 'Desconectado de precios',
      nav_dashboard: 'Panel',
      nav_autobot: 'Bot Auto',
      nav_mt5: 'Terminal MT5',
      nav_analysis: 'Análisis',
      nav_news: 'Noticias',
      nav_risk: 'Riesgo',
      nav_audit: 'Registro',
      nav_settings: 'Ajustes',
      market_label: 'Mercado:',
      kpi_market: 'Mercado Seleccionado',
      kpi_price: 'Precio en Vivo',
      kpi_trend: 'Tendencia del Mercado',
      kpi_signal: 'Señal / Fuerza',
      chart_title: 'Gráfico 15m con EMA 20 / EMA 50',
      paper_title: 'Cuenta Demo (Paper Trading)',
      services_title: 'Estado de Servicios',
      autobot_title: 'Motor de Trading Automático (DEMO + LIVE)',
      settings_lang_title: 'Idioma y Preferencias'
    }
  };

  function stripTrailingSlashes(url) {
    var s = String(url || '').trim();
    while (s.endsWith('/')) {
      s = s.slice(0, -1);
    }
    return s;
  }

  function getSavedConfig(key, fallback) {
    try {
      return window.localStorage.getItem(key) || fallback;
    } catch (_) {
      return fallback;
    }
  }

  function saveConfig(key, val) {
    try {
      window.localStorage.setItem(key, val);
    } catch (_) {}
  }

  var initialBackendUrl = stripTrailingSlashes(getSavedConfig('hoksha_backend_url', DEFAULT_BACKEND_URL));
  var initialAdminToken = getSavedConfig('hoksha_admin_token', '');

  var account = paperMod ? paperMod.createPaperAccount({ initialBalance: 10000, dailyLossLimitPercent: 3 }) : null;
  var dataClient = providerMod.createClient({
    backendBaseUrl: initialBackendUrl,
    adminToken: initialAdminToken
  });

  var state = {
    backendUrl: initialBackendUrl,
    adminToken: initialAdminToken,
    lang: getSavedConfig('hoksha_lang', 'ar'),
    refreshSec: Number(getSavedConfig('hoksha_refresh_sec', '15')) || 15,
    selectedSymbol: markets ? markets.getDefaultSymbol() : 'XAU/USD',
    dualModeActive: false,
    autoBotRunning: false,
    autoBotTimer: null,
    priceTimer: null,
    dataAvailable: false,
    dataStale: true,
    lastPrice: null,
    lastUpdateIso: null,
    priceSource: 'غير متصل',
    connectionError: 'جاري الاتصال بخادم البيانات...',
    candlesByTf: { '5m': [], '15m': [], '1h': [], '4h': [] },
    lastAnalysis: null,
    newsItems: [],
    newsStatus: 'بانتظار التحديث',
    mt5Url: getSavedConfig('hoksha_mt5_url', ''),
    mt5Token: getSavedConfig('hoksha_mt5_token', ''),
    mt5Connected: false,
    mt5StatusText: 'غير متصل',
    mt5AccountInfo: null,
    auditLog: []
  };

  function el(id) { return document.getElementById(id); }

  function applyLanguage(lang) {
    var dict = I18N[lang] || I18N.ar;
    state.lang = lang;
    saveConfig('hoksha_lang', lang);
    document.documentElement.lang = lang;
    document.documentElement.dir = dict.dir;
    document.querySelectorAll('[data-i18n]').forEach(function (node) {
      var k = node.getAttribute('data-i18n');
      if (dict[k]) node.textContent = dict[k];
    });
  }

  function addAudit(type, message) {
    state.auditLog.unshift({
      time: new Date().toISOString().replace('T', ' ').slice(0, 19),
      type: type,
      message: message
    });
    if (state.auditLog.length > 100) state.auditLog.pop();
    renderAudit();
  }

  function formatNumber(n, decimals) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
    return n.toFixed(decimals === undefined ? 2 : decimals);
  }

  function getTwelveSymbol() {
    if (markets && typeof markets.getInstrument === 'function') {
      var inst = markets.getInstrument(state.selectedSymbol);
      if (inst && inst.twelveDataSymbol) return inst.twelveDataSymbol;
    }
    return state.selectedSymbol || 'XAU/USD';
  }

  async function syncMarketData() {
    if (!state.backendUrl) {
      state.connectionError = 'يرجى ضبط رابط الخادم الوسيط في الإعدادات.';
      renderAll();
      return;
    }

    var twelveSym = getTwelveSymbol();
    var priceRes = await dataClient.fetchPrice(twelveSym);

    if (priceRes.ok) {
      state.dataAvailable = true;
      state.dataStale = false;
      state.lastPrice = priceRes.price;
      state.lastUpdateIso = priceRes.lastUpdateIso;
      state.priceSource = priceRes.source || 'Vercel / Twelve Data';
      state.connectionError = '';
    } else {
      state.dataAvailable = false;
      state.dataStale = true;
      state.connectionError = priceRes.messageAr || 'تعذر جلب السعر';
    }

    var tsRes = await dataClient.fetchTimeSeries(twelveSym, '15min', 120);
    if (tsRes.ok && Array.isArray(tsRes.candles)) {
      state.candlesByTf['15m'] = tsRes.candles;
      if (analysis && typeof analysis.analyzeMultiTimeframe === 'function') {
        state.lastAnalysis = analysis.analyzeMultiTimeframe(state.candlesByTf);
      }
      if (chartMod && typeof chartMod.renderCandles === 'function') {
        var canvas = el('priceChartCanvas') || el('mainChart');
        if (canvas) chartMod.renderCandles(canvas, tsRes.candles);
      }
    }

    renderAll();
  }

  function startLivePolling() {
    if (state.priceTimer) clearInterval(state.priceTimer);
    syncMarketData();
    state.priceTimer = setInterval(syncMarketData, state.refreshSec * 1000);
  }

  async function runAutoBotTick() {
    if (!state.backendUrl) return;
    var res = await dataClient.request('/api/auto-trade/tick', { method: 'POST' });

    if (!res.ok) {
      addAudit('AUTO_ERR', res.messageAr || 'تعذر الاتصال بمحرك التداول الآلي على السيرفر.');
      return;
    }

    var data = res.data;
    if (data && data.ok) {
      if (data.state && Array.isArray(data.state.logs)) {
        var logsBox = el('autoBotLogsBox');
        if (logsBox) logsBox.textContent = data.state.logs.join('\n') || 'لا توجد سجلات بعد.';
      }
      if (data.signal === 'BUY' || data.signal === 'SELL') {
        var targets = Array.isArray(data.executed_on) ? data.executed_on : [];
        addAudit('AUTO_SIGNAL', 'إشارة آلية ' + data.signal + ' على ' + data.symbol + ' @ ' + data.price);

        if (targets.indexOf('DEMO') !== -1 && state.dataAvailable && account) {
          var inst = markets ? markets.getInstrument(state.selectedSymbol) : null;
          var slDist = data.price * 0.003;
          var sl = data.signal === 'BUY' ? data.price - slDist : data.price + slDist;
          var tp = data.signal === 'BUY' ? data.price + slDist * 2 : data.price - slDist * 2;
          account.openPaperTrade({
            dataAvailable: true,
            dataStale: false,
            symbol: state.selectedSymbol,
            side: data.signal,
            entryPrice: data.price,
            lots: 0.01,
            contractSize: inst ? inst.contractSize : 100,
            stopLoss: sl,
            takeProfit: tp
          });
        }
      }
      renderDashboard();
    }
  }

  function bindAutoBotControls() {
    var startBtn = el('startAutoBotBtn');
    var stopBtn = el('stopAutoBotBtn');
    var tickBtn = el('tickNowBtn');
