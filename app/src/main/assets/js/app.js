(function () {
  'use strict';

  const markets = window.HokshaMarkets;
  const analysis = window.HokshaAnalysis;
  const risk = window.HokshaRisk;
  const paperMod = window.HokshaPaper;
  const providerMod = window.HokshaDataProvider;
  const newsMod = window.HokshaNews;
  const chartMod = window.HokshaChart;

  const account = paperMod.createPaperAccount({ initialBalance: 10000, dailyLossLimitPercent: 3 });
  const dataClient = providerMod.createClient({ backendBaseUrl: '' });

  const state = {
    selectedSymbol: markets.getDefaultSymbol(),
    dataAvailable: false,
    dataStale: true,
    lastPrice: null,
    lastUpdateIso: null,
    priceSource: 'غير متصل',
    connectionError: 'لا يوجد Backend Proxy مضبوط أو مفتاح Twelve Data نشط — لا يتم عرض أسعار افتراضية.',
    candlesByTf: { '5m': [], '15m': [], '1h': [], '4h': [] },
    lastAnalysis: null,
    newsItems: [],
    newsStatus: 'لم يتم الجلب بعد — يتطلب اتصالاً عبر الجسر الأصلي أو Backend Proxy.',
    mt5Url: '',
    mt5Token: '', // In-memory ONLY, never stored in browser storage
    mt5Connected: false,
    mt5StatusText: 'غير متصل',
    mt5AccountInfo: null,
    mt5Positions: [],
    auditLog: []
  };

  function el(id) { return document.getElementById(id); }

  function addAudit(type, message) {
    state.auditLog.unshift({
      time: new Date().toISOString().replace('T', ' ').slice(0, 19),
      type,
      message
    });
    if (state.auditLog.length > 100) state.auditLog.pop();
    renderAudit();
  }

  function formatNumber(n, decimals) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
    return n.toFixed(decimals === undefined ? 2 : decimals);
  }

  function renderTabs() {
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-tab');
        document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        const panel = el('tab-' + target);
        if (panel) panel.classList.add('active');
        if (target === 'dashboard') renderChart();
      });
    });
  }

  function populateMarkets() {
    const sel = el('symbolSelect');
    if (!sel) return;
    sel.innerHTML = '';
    markets.listInstruments().forEach((inst) => {
      const opt = document.createElement('option');
      opt.value = inst.symbol;
      opt.textContent = `${inst.shortName} — ${inst.displayName}${inst.enabledByDefault ? '' : ' (جاهز للتفعيل)'}`;
      if (inst.symbol === state.selectedSymbol) opt.selected = true;
      sel.appendChild(opt);
    });
    sel.addEventListener('change', () => {
      state.selectedSymbol = sel.value;
      state.dataAvailable = false;
      state.dataStale = true;
      state.lastPrice = null;
      state.lastUpdateIso = null;
      state.candlesByTf = { '5m': [], '15m': [], '1h': [], '4h': [] };
      state.lastAnalysis = analysis.analyzeMultiTimeframe(state.candlesByTf);
      addAudit('MARKET', `تم تغيير السوق إلى ${state.selectedSymbol}`);
      renderAll();
    });
  }

  function renderModeControls() {
    const demoBtn = el('modeDemoBtn');
    const liveBtn = el('modeLiveBtn');
    const modeBadge = el('activeModeBadge');
    const liveAllowed = account.isLiveTradingAllowed();

    if (demoBtn) demoBtn.classList.toggle('active', !liveAllowed);
    if (liveBtn) liveBtn.classList.toggle('active', liveAllowed);

    if (modeBadge) {
      if (liveAllowed) {
        modeBadge.className = 'badge red';
        modeBadge.textContent = 'الوضع الحالي: LIVE TRADING (مفعّل لهذه الجلسة)';
      } else {
        modeBadge.className = 'badge green';
        modeBadge.textContent = 'الوضع الحالي: DEMO / PAPER TRADING (الآمن)';
      }
    }
    const execLiveBtn = el('mt5ExecLiveBtn');
    if (execLiveBtn) execLiveBtn.disabled = !liveAllowed;
  }

  function renderChart() {
    const canvas = el('priceChart');
    if (!canvas || !chartMod) return;
    const candles = state.candlesByTf['15m'] || [];
    const closes = candles.map((c) => c.close);
    const overlays = candles.length >= 20
      ? { ema20: analysis.calcEMA(closes, 20), ema50: analysis.calcEMA(closes, 50) }
      : null;
    chartMod.renderCandles(canvas, candles, overlays);
  }

  function renderDashboard() {
    const inst = markets.getInstrument(state.selectedSymbol);
    const pill = el('connectionPill');
    const pillText = el('connectionText');
    const banner = el('dataAlertBanner');

    if (state.dataAvailable && !state.dataStale) {
      pill.className = 'status-pill live';
      pillText.textContent = 'متصل — بيانات حديثة';
      banner.className = 'alert-banner ok';
      banner.textContent = `المصدر: ${state.priceSource} | آخر تحديث ناجح: ${state.lastUpdateIso}`;
    } else if (state.dataAvailable && state.dataStale) {
      pill.className = 'status-pill warn';
      pillText.textContent = 'بيانات متأخرة';
      banner.className = 'alert-banner';
      banner.textContent = 'تنبيه: البيانات الحالية متأخرة عن الحد المسموح — تم تعليق إصدار إشارات جديدة وتحويل النتيجة إلى WAIT.';
    } else {
      pill.className = 'status-pill';
      pillText.textContent = 'غير متصل بمصدر الأسعار';
      banner.className = 'alert-banner danger';
      banner.textContent = `تنبيه غياب البيانات: ${state.connectionError}`;
    }

    el('kpiMarket').textContent = inst ? inst.shortName : state.selectedSymbol;
    el('kpiMarketName').textContent = inst ? inst.displayName : 'غير محدد';
    el('kpiPrice').textContent = state.dataAvailable ? formatNumber(state.lastPrice, inst ? inst.priceDecimals : 2) : '—';
    el('kpiLastUpdate').textContent = state.lastUpdateIso ? `آخر تحديث: ${state.lastUpdateIso}` : 'لا يوجد تحديث ناجح بعد';

    const mtf = state.lastAnalysis || analysis.analyzeMultiTimeframe(state.candlesByTf);
    const trendLabels = { BULLISH: 'صاعد', BEARISH: 'هابط', SIDEWAYS: 'عرضي', UNKNOWN: 'غير متاح' };
    el('kpiTrend').textContent = trendLabels[mtf.trend] || 'غير متاح';
    el('kpiSignal').textContent = mtf.signal;
    el('kpiSignal').style.color = mtf.signal === 'BUY' ? 'var(--green)' : mtf.signal === 'SELL' ? 'var(--red)' : 'var(--orange)';
    el('kpiStrength').textContent = mtf.strength === null ? 'غير متاحة (نقص بيانات)' : `${mtf.strength}%`;
    el('kpiMtfSummary').textContent = mtf.summaryAr;

    el('kpiNewsStatus').textContent = state.newsItems.length > 0 ? `${state.newsItems.length} خبر متاح` : 'بانتظار الجلب';
    el('kpiNewsSub').textContent = state.newsStatus;

    const status = account.getStatus(state.dataAvailable ? { [state.selectedSymbol]: state.lastPrice } : {});
    el('kpiPaperBalance').textContent = `${formatNumber(status.balance, 2)} USD`;
    el('kpiPaperSub').textContent = `صفقات تجريبية مفتوحة: ${status.openPositions.length} | حد الخسارة اليومي: ${status.dailyLossLimitPercent}%`;

    el('serviceBackend').textContent = dataClient.getBackendStatus().configured ? 'مضبوط' : 'غير متصل';
    el('serviceNative').textContent = window.HokshaNative ? 'متاح داخل Android' : 'وضع متصفح';
    el('serviceMt5').textContent = state.mt5StatusText;
    el('serviceLive').textContent = account.isLiveTradingAllowed() ? 'مفعّل لهذه الجلسة (حذر!)' : 'مغلق (الوضع الآمن)';

    renderModeControls();
    renderChart();
    renderPaperPositions();
  }

  function renderPaperPositions() {
    const tbody = el('paperPositionsBody');
    if (!tbody) return;
    const status = account.getStatus(state.dataAvailable ? { [state.selectedSymbol]: state.lastPrice } : {});
    if (status.openPositions.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="color:var(--muted);">لا توجد صفقات تجريبية مفتوحة حالياً</td></tr>';
      return;
    }
    tbody.innerHTML = '';
    status.openPositions.forEach((p) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${p.id}</td>
        <td>${p.symbol}</td>
        <td><span class="badge ${p.side === 'BUY' ? 'green' : 'red'}">${p.side}</span></td>
        <td>${p.lots}</td>
        <td>${formatNumber(p.entryPrice, 2)}</td>
        <td>${p.unrealizedPnL !== null ? formatNumber(p.unrealizedPnL, 2) + ' USD' : '—'}</td>
      `;
      tbody.appendChild(tr);
    });
  }

  function renderAnalysis() {
    const mtf = state.lastAnalysis || analysis.analyzeMultiTimeframe(state.candlesByTf);
    const tbody = el('mtfTableBody');
    if (!tbody) return;
    tbody.innerHTML = '';
    ['5m', '15m', '1h', '4h'].forEach((tf) => {
      const r = mtf.timeframes[tf];
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${tf}</strong></td>
        <td><span class="badge ${r.signal === 'BUY' ? 'green' : r.signal === 'SELL' ? 'red' : 'orange'}">${r.signal}</span></td>
        <td>${r.strength === null ? '—' : r.strength + '%'}</td>
        <td>${r.indicators ? formatNumber(r.indicators.ema20, 2) + ' / ' + formatNumber(r.indicators.ema50, 2) : '—'}</td>
        <td>${r.indicators ? formatNumber(r.indicators.rsi14, 1) : '—'}</td>
        <td>${r.indicators ? formatNumber(r.indicators.atr14, 2) : '—'}</td>
        <td>${r.dataStatus} (${r.candleCount} شمعة)</td>
      `;
      tbody.appendChild(tr);
    });
  }

  function renderNews() {
    const sourcesWrap = el('newsSourcesList');
    if (sourcesWrap) {
      sourcesWrap.innerHTML = '';
      newsMod.TRACKED_SOURCES.forEach((s) => {
        const div = document.createElement('div');
        div.className = 'news-item';
        const link = s.url ? `<a href="${s.url}" target="_blank" rel="noopener noreferrer">${s.name}</a>` : s.name;
        div.innerHTML = `<div><strong>${s.category}</strong> <span class="badge ${s.impact === 'HIGH' ? 'red' : 'blue'}">${s.impact}</span></div><div class="news-meta">المصدر: ${link}</div>`;
        sourcesWrap.appendChild(div);
      });
    }
    const feedWrap = el('newsFeedList');
    if (feedWrap) {
      if (state.newsItems.length === 0) {
        feedWrap.innerHTML = `<div class="news-meta">${state.newsStatus}</div>`;
      } else {
        feedWrap.innerHTML = '';
        state.newsItems.forEach((item) => {
          const d = document.createElement('div');
          d.className = 'news-item';
          const urlHtml = item.url ? `<a href="${item.url}" target="_blank" rel="noopener noreferrer">الرابط الرسمي</a>` : 'بدون رابط';
          d.innerHTML = `
            <div><span class="badge green">خبر مؤكد</span> <strong>${item.confirmedHeadline}</strong></div>
            <div class="news-meta">المصدر: ${item.source} | التوقيت: ${item.publishedAt || 'غير محدد'} | ${urlHtml}</div>
            <div class="news-note"><strong>تفسير تحليلي منفصل:</strong> ${item.analyticalNote}</div>
          `;
          feedWrap.appendChild(d);
        });
      }
    }
  }

  function renderAudit() {
    const tbody = el('auditLogBody');
    if (!tbody) return;
    if (state.auditLog.length === 0) {
      tbody.innerHTML = '<tr><td colspan="3" style="color:var(--muted);">لا توجد أحداث مسجلة بعد</td></tr>';
      return;
    }
    tbody.innerHTML = '';
    state.auditLog.forEach((entry) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${entry.time}</td><td><span class="badge blue">${entry.type}</span></td><td>${entry.message}</td>`;
      tbody.appendChild(tr);
    });
  }

  function bindModeButtons() {
    const demoBtn = el('modeDemoBtn');
    const liveBtn = el('modeLiveBtn');
    const modal = el('liveConfirmModal');
    const cancelBtn = el('cancelLiveModalBtn');
    const confirmBtn = el('confirmLiveModalBtn');

    if (demoBtn) {
      demoBtn.addEventListener('click', () => {
        const res = account.switchToPaperMode();
        addAudit('MODE', res.messageAr);
        renderDashboard();
      });
    }
    if (liveBtn && modal) {
      liveBtn.addEventListener('click', () => {
        if (account.isLiveTradingAllowed()) return;
        el('liveModalError').textContent = '';
        modal.classList.add('open');
      });
    }
    if (cancelBtn && modal) {
      cancelBtn.addEventListener('click', () => modal.classList.remove('open'));
    }
    if (confirmBtn && modal) {
      confirmBtn.addEventListener('click', () => {
        const res = account.armLiveMode({
          riskAcknowledged: el('chkRiskAck').checked,
          safetyChecklistPassed: el('chkSafetyPassed').checked,
          mt5BridgeVerified: el('chkMt5Verified').checked && state.mt5Connected,
          confirmationPhrase: el('livePhraseInput').value
        });
        if (!res.ok) {
          el('liveModalError').textContent = res.reasonAr;
          addAudit('LIVE_BLOCKED', res.reasonAr);
          return;
        }
        modal.classList.remove('open');
        el('livePhraseInput').value = '';
        addAudit('LIVE_ARMED', res.messageAr);
        renderDashboard();
      });
    }
  }

  function bindMt5Panel() {
    const out = el('mt5Output');
    function readMt5Config() {
      state.mt5Url = (el('mt5UrlInput').value || '').trim();
      state.mt5Token = (el('mt5TokenInput').value || '').trim();
    }

    function showMt5Msg(ok, msg) {
      out.innerHTML = `<div class="alert-banner ${ok ? 'ok' : 'danger'}">${msg}</div>`;
    }

    el('mt5HealthBtn')?.addEventListener('click', () => {
      readMt5Config();
      if (!state.mt5Url.startsWith('https://')) {
        state.mt5Connected = false;
        state.mt5StatusText = 'غير متصل (يلزم HTTPS)';
        showMt5Msg(false, 'يجب إدخال رابط HTTPS صالح لجسر MT5.');
        renderDashboard();
        return;
      }
      if (window.HokshaNative && window.HokshaNative.mt5Health) {
        addAudit('MT5', 'فحص اتصال جسر MT5...');
        window.HokshaNative.mt5Health(state.mt5Url, state.mt5Token);
      } else {
        showMt5Msg(false, 'جسر Android الأصلي غير متاح في وضع المتصفح. شغّل التطبيق على Android للاتصال الآمن.');
      }
    });

    el('mt5AccountBtn')?.addEventListener('click', () => {
      readMt5Config();
      if (window.HokshaNative && window.HokshaNative.mt5Account) {
        window.HokshaNative.mt5Account(state.mt5Url, state.mt5Token);
      } else {
        showMt5Msg(false, 'يتطلب تشغيل التطبيق على Android.');
      }
    });

    el('mt5ExecDemoBtn')?.addEventListener('click', () => {
      const sym = el('mt5Symbol').value || state.selectedSymbol;
      const side = el('mt5Side').value;
      const lots = Number(el('mt5Lots').value);
      const sl = el('mt5Sl').value;
      const tp = el('mt5Tp').value;
      const inst = markets.getInstrument(sym);
      const res = account.openPaperTrade({
        dataAvailable: state.dataAvailable,
        dataStale: state.dataStale,
        symbol: sym,
        side,
        entryPrice: state.lastPrice,
        lots,
        contractSize: inst ? inst.contractSize : 100,
        stopLoss: sl,
        takeProfit: tp
      });
      if (res.ok) {
        showMt5Msg(true, `تم تنفيذ صفقة تجريبية (${res.position.id}): ${side} ${lots} ${sym}`);
        addAudit('PAPER_ORDER', `${side} ${lots} ${sym} @ ${state.lastPrice}`);
      } else {
        showMt5Msg(false, res.reasonAr);
        addAudit('PAPER_BLOCKED', res.reasonAr);
      }
      renderDashboard();
    });

    el('mt5ExecLiveBtn')?.addEventListener('click', () => {
      readMt5Config();
      const prep = account.prepareLiveOrder({
        dataAvailable: state.dataAvailable,
        dataStale: state.dataStale,
        symbol: el('mt5Symbol').value || state.selectedSymbol,
        side: el('mt5Side').value,
        lots: Number(el('mt5Lots').value),
        stopLoss: el('mt5Sl').value,
        takeProfit: el('mt5Tp').value
      });
      if (!prep.ok) {
        showMt5Msg(false, prep.reasonAr);
        addAudit('LIVE_BLOCKED', prep.reasonAr);
        return;
      }
      if (window.HokshaNative && window.HokshaNative.mt5Order) {
        window.HokshaNative.mt5Order(state.mt5Url, state.mt5Token, JSON.stringify(prep.payload));
        addAudit('LIVE_SENT', `أُرسل طلب حقيقي موثق إلى جسر MT5: ${prep.payload.side} ${prep.payload.volume} ${prep.payload.symbol}`);
      } else {
        showMt5Msg(false, 'لا يمكن إرسال أمر حقيقي في وضع المتصفح — يتطلب تطبيق Android متصلاً بجسر MT5 HTTPS.');
      }
    });
  }

  function bindRiskCalculator() {
    el('calcRiskBtn')?.addEventListener('click', () => {
      const inst = markets.getInstrument(state.selectedSymbol);
      const out = el('riskOutput');
      const status = account.getStatus({});
      const res = risk.calculatePosition({
        instrument: inst,
        dataAvailable: state.dataAvailable,
        dataStale: state.dataStale,
        accountBalance: Number(el('riskBalance').value),
        riskPercent: Number(el('riskPct').value),
        entryPrice: Number(el('riskEntry').value),
        stopLoss: Number(el('riskSl').value),
        takeProfit: el('riskTp').value,
        dailyRealizedPnL: status.dailyRealizedPnL,
        dailyLossLimitPercent: Number(el('riskDailyLimit').value),
        brokerLeverage: el('riskLeverage').value
      });
      if (!res.allowed) {
        out.innerHTML = `<div class="alert-banner danger">${res.reasonAr}</div>`;
        return;
      }
      out.innerHTML = `<div class="alert-banner ok"><strong>${res.side}</strong> | الحجم المقترح: <strong>${res.recommendedLots} Lot</strong> | المخاطرة: <strong>${res.riskAmount.toFixed(2)} ${res.quoteCurrency}</strong> | R:R: <strong>${res.riskReward !== null ? res.riskReward.toFixed(2) : '—'}</strong> | قيمة النقطة: ${res.pipValuePerLot.toFixed(2)} (Pip=${res.pipSize})<br/><small>${res.marginNoteAr}${res.estimatedMargin !== null ? ' — الهامش: ' + res.estimatedMargin.toFixed(2) : ''}</small></div>`;
    });
  }

  function bindBackendControl() {
    el('applyBackendBtn')?.addEventListener('click', async () => {
      const url = (el('backendUrlInput').value || '').trim();
      if (!url) {
        dataClient.setBackendUrl('');
        state.connectionError = 'تم مسح عنوان الخادم الوسيط — حماية المفاتيح الخادمية غير نشطة.';
        renderAll();
        return;
      }
      if (!url.startsWith('https://') && !url.startsWith('http://127.0.0.1') && !url.startsWith('http://localhost')) {
        state.connectionError = 'يجب استخدام HTTPS للخادم الوسيط.';
        renderAll();
        return;
      }
      dataClient.setBackendUrl(url);
      const inst = markets.getInstrument(state.selectedSymbol);
      const priceRes = await dataClient.fetchPrice(inst.twelveDataSymbol);
      if (priceRes.ok) {
        state.dataAvailable = true;
        state.dataStale = false;
        state.lastPrice = priceRes.price;
        state.lastUpdateIso = priceRes.lastUpdateIso;
        state.priceSource = priceRes.source;
        state.connectionError = '';
        addAudit('PRICE', `تم جلب السعر ${priceRes.price} لـ ${inst.symbol}`);
      } else {
        state.dataAvailable = false;
        state.dataStale = true;
        state.connectionError = priceRes.messageAr;
        addAudit('ERROR', priceRes.messageAr);
      }
      renderAll();
    });

    el('refreshNewsBtn')?.addEventListener('click', () => {
      if (window.HokshaNative && window.HokshaNative.fetchOfficialNews) {
        window.HokshaNative.fetchOfficialNews();
        addAudit('NEWS', 'تم طلب تحديث الأخبار الرسمية (Fed / BLS / BEA)');
      } else {
        state.newsStatus = 'جلب الأخبار المباشر يتطلب تشغيل التطبيق على Android.';
        renderNews();
      }
    });
  }

  window.onMT5Result = function (payload) {
    if (!payload || typeof payload !== 'object') return;
    const out = el('mt5Output');
    if (payload.action === 'health') {
      state.mt5Connected = Boolean(payload.ok);
      state.mt5StatusText = payload.ok
        ? `متصل (MT5 متاح: ${payload.mt5_package_installed ? 'نعم' : 'لا'})`
        : (payload.message_ar || 'فشل الاتصال');
    }
    if (payload.action === 'account' && payload.ok) {
      state.mt5AccountInfo = payload;
    }
    out.innerHTML = `<div class="alert-banner ${payload.ok ? 'ok' : 'danger'}">${payload.message_ar || JSON.stringify(payload)}</div>`;
    addAudit('MT5_' + String(payload.action || 'EVENT').toUpperCase(), payload.message_ar || (payload.ok ? 'نجاح' : 'فشل'));
    renderDashboard();
  };

  window.onNativeNewsResult = function (items, statusMsg) {
    if (Array.isArray(items)) {
      state.newsItems = items.map((x) => newsMod.classifyItem(x));
    }
    state.newsStatus = statusMsg || 'تم التحديث';
    addAudit('NEWS', state.newsStatus);
    renderNews();
    renderDashboard();
  };

  function renderAll() {
    renderDashboard();
    renderAnalysis();
    renderNews();
    renderAudit();
  }

  document.addEventListener('DOMContentLoaded', () => {
    renderTabs();
    populateMarkets();
    bindModeButtons();
    bindMt5Panel();
    bindRiskCalculator();
    bindBackendControl();
    state.lastAnalysis = analysis.analyzeMultiTimeframe(state.candlesByTf);
    addAudit('INIT', 'تم تشغيل HOKSHA PRO v2 v1.8.1 على الوضع التجريبي الآمن (DEMO / PAPER)');
    renderAll();
  });
})();
