(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HokshaPaper = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TRADING_MODE = Object.freeze({
    SIGNALS_ONLY: 'SIGNALS_ONLY',
    PAPER_TRADING: 'PAPER_TRADING',
    LIVE_TRADING: 'LIVE_TRADING'
  });

  const DEFAULTS = Object.freeze({
    initialBalance: 10000,
    dailyLossLimitPercent: 3,
    maxPriceAgeMs: 30000,
    maxFutureClockSkewMs: 5000,
    minLot: 0.01,
    maxLot: 100,
    lotStep: 0.01,
    contractSize: 100,
    dayBoundaryTimeZone: 'UTC',
    requireStopLoss: true,
    requirePaperQuoteTimestamp: true
  });

  function finitePositive(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0;
  }

  function parseTimestamp(value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value < 1e12 ? value * 1000 : value;
    }

    if (typeof value === 'string' && value.trim()) {
      const n = Number(value);

      if (Number.isFinite(n)) {
        return n < 1e12 ? n * 1000 : n;
      }

      const parsed = Date.parse(value);
      return Number.isFinite(parsed) ? parsed : null;
    }

    return null;
  }

  function normalizedSymbol(value) {
    const symbol = String(value || 'XAU/USD').trim().toUpperCase();
    return symbol || 'XAU/USD';
  }

  function createPaperAccount(options) {
    const opts = Object.assign({}, DEFAULTS, options || {});

    const initialBalance = finitePositive(opts.initialBalance)
      ? Number(opts.initialBalance)
      : DEFAULTS.initialBalance;

    const dailyLossLimitPercent = finitePositive(opts.dailyLossLimitPercent)
      ? Number(opts.dailyLossLimitPercent)
      : DEFAULTS.dailyLossLimitPercent;

    const maxPriceAgeMs = finitePositive(opts.maxPriceAgeMs)
      ? Number(opts.maxPriceAgeMs)
      : DEFAULTS.maxPriceAgeMs;

    const now = typeof opts.now === 'function' ? opts.now : Date.now;
    const timeZone = String(opts.dayBoundaryTimeZone || 'UTC');

    let dateFormatter;

    try {
      dateFormatter = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });

      dateFormatter.format(new Date(now()));
    } catch (_) {
      dateFormatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'UTC',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });
    }

    function currentDayKey() {
      const parts = dateFormatter.formatToParts(new Date(now()));
      const values = {};

      parts.forEach((part) => {
        if (part.type !== 'literal') {
          values[part.type] = part.value;
        }
      });

      return values.year + '-' + values.month + '-' + values.day;
    }

    function isoNow() {
      return new Date(now()).toISOString();
    }

    let state = {
      mode: TRADING_MODE.PAPER_TRADING,
      liveTradingArmed: false,
      liveAuthorization: null,
      liveArmedAt: null,

      initialBalance,
      balance: initialBalance,

      dailyLossLimitPercent,
      dailyRealizedPnL: 0,
      dailyStartBalance: initialBalance,
      dailyStartUnrealizedPnL: 0,

      dailyRiskReliable: true,
      dailyBaselineLocked: false,
      dayKey: currentDayKey(),

      openPositions: [],
      closedTrades: [],
      nextId: 1
    };

    // يحتفظ السعر بتوقيته الأصلي ولا يتم تحديث توقيته بمجرد قراءته.
    const lastKnownPrices = Object.create(null);

    function isLiveTradingAllowed() {
      const authorization = state.liveAuthorization;

      return (
        state.mode === TRADING_MODE.LIVE_TRADING &&
        state.liveTradingArmed === true &&
        Boolean(authorization && authorization.token) &&
        authorization.expiresAt > now() &&
        authorization.used !== true
      );
    }

    function disarmLiveMode() {
      state.mode = TRADING_MODE.PAPER_TRADING;
      state.liveTradingArmed = false;
      state.liveAuthorization = null;
      state.liveArmedAt = null;
    }

    function switchToPaperMode() {
      disarmLiveMode();

      return {
        ok: true,
        mode: state.mode,
        liveTradingEnabled: false,
        messageAr: 'تم التبديل إلى الوضع التجريبي (PAPER / DEMO).'
      };
    }

    function normalizeQuote(rawQuote, defaultTimestamp) {
      let price;
      let timestamp;
      let explicitlyStale = false;

      if (
        typeof rawQuote === 'number' ||
        typeof rawQuote === 'string'
      ) {
        price = Number(rawQuote);
        timestamp = defaultTimestamp;

      } else if (rawQuote && typeof rawQuote === 'object') {
        price = Number(
          rawQuote.price !== undefined
            ? rawQuote.price
            : rawQuote.currentPrice !== undefined
              ? rawQuote.currentPrice
              : rawQuote.close
        );

        timestamp = parseTimestamp(
          rawQuote.timestamp !== undefined
            ? rawQuote.timestamp
            : rawQuote.time !== undefined
              ? rawQuote.time
              : rawQuote.datetime
        );

        explicitlyStale =
          rawQuote.stale === true ||
          rawQuote.isStale === true;
      }

      if (!finitePositive(price) || !Number.isFinite(timestamp)) {
        return null;
      }

      return {
        price,
        timestamp,
        explicitlyStale
      };
    }

    function ingestPriceMap(priceMap) {
      if (
        !priceMap ||
        typeof priceMap !== 'object' ||
        Array.isArray(priceMap)
      ) {
        return;
      }

      const receivedAt = now();

      Object.keys(priceMap).forEach((rawSymbol) => {
        const symbol = normalizedSymbol(rawSymbol);
        const quote = normalizeQuote(
          priceMap[rawSymbol],
          receivedAt
        );

        if (quote) {
          lastKnownPrices[symbol] = quote;
        }
      });
    }

    function getFreshQuote(symbol) {
      const quote = lastKnownPrices[normalizedSymbol(symbol)];

      if (!quote || quote.explicitlyStale) {
        return null;
      }

      const age = now() - quote.timestamp;

      if (
        age < -Number(opts.maxFutureClockSkewMs) ||
        age > maxPriceAgeMs
      ) {
        return null;
      }

      return quote;
    }

    function getUnrealizedSnapshot() {
      let total = 0;
      const positions = [];
      let complete = true;

      state.openPositions.forEach((position) => {
        const quote = getFreshQuote(position.symbol);

        if (!quote) {
          complete = false;

          positions.push({
            position,
            quote: null,
            pnl: null
          });

          return;
        }

        const direction = position.side === 'BUY' ? 1 : -1;

        const pnl =
          (quote.price - position.entryPrice) *
          direction *
          position.lots *
          position.contractSize;

        total += pnl;

        positions.push({
          position,
          quote,
          pnl
        });
      });

      return {
        total,
        complete,
        positions
      };
    }

    function establishDailyBaselineIfPossible(snapshot) {
      if (
        state.dailyRiskReliable ||
        state.dailyBaselineLocked ||
        !snapshot.complete ||
        state.openPositions.length === 0
      ) {
        return;
      }

      state.dailyStartUnrealizedPnL = snapshot.total;
      state.dailyRiskReliable = true;
    }

    function ensureDailyWindow() {
      const key = currentDayKey();

      if (key === state.dayKey) {
        return false;
      }

      state.dayKey = key;
      state.dailyRealizedPnL = 0;
      state.dailyStartBalance = state.balance;

      const snapshot = getUnrealizedSnapshot();

      state.dailyStartUnrealizedPnL = snapshot.complete
        ? snapshot.total
        : null;

      state.dailyRiskReliable = snapshot.complete;

      state.dailyBaselineLocked = false;

      return true;
    }

    function getDailyMetrics(snapshot) {
      const valuation = snapshot || getUnrealizedSnapshot();

      establishDailyBaselineIfPossible(valuation);

      const limitAmount =
        (state.dailyStartBalance * state.dailyLossLimitPercent) / 100;

      const dailyPnL =
        state.dailyRiskReliable && valuation.complete
          ? state.dailyRealizedPnL +
            valuation.total -
            state.dailyStartUnrealizedPnL
          : null;

      return {
        dayKey: state.dayKey,
        dailyStartBalance: state.dailyStartBalance,
        dailyRealizedPnL: state.dailyRealizedPnL,
        dailyUnrealizedPnL: valuation.complete
          ? valuation.total
          : null,

        dailyPnL,
        dailyLossLimitPercent: state.dailyLossLimitPercent,
        dailyLossLimitAmount: limitAmount,

        dailyRiskReliable:
          state.dailyRiskReliable && valuation.complete,

        dailyLossBreached:
          dailyPnL === null
            ? null
            : dailyPnL <= -limitAmount
      };
    }

    function getSymbolSpec(symbol, override) {
      const registry =
        opts.symbolSpecs &&
        opts.symbolSpecs[normalizedSymbol(symbol)];

      const spec = Object.assign(
        {},
        opts.defaultSymbolSpec || {},
        registry || {},
        override || {}
      );

      const minLot = Number(
        spec.minLot !== undefined
          ? spec.minLot
          : spec.volumeMin !== undefined
            ? spec.volumeMin
            : opts.minLot
      );

      const maxLot = Number(
        spec.maxLot !== undefined
          ? spec.maxLot
          : spec.volumeMax !== undefined
            ? spec.volumeMax
            : opts.maxLot
      );

      const lotStep = Number(
        spec.lotStep !== undefined
          ? spec.lotStep
          : spec.volumeStep !== undefined
            ? spec.volumeStep
            : opts.lotStep
      );

      return {
        minLot,
        maxLot,
        lotStep
      };
    }

    function validateLots(symbol, lots, override) {
      const spec = getSymbolSpec(symbol, override);

      if (
        !finitePositive(lots) ||
        !finitePositive(spec.minLot) ||
        !finitePositive(spec.maxLot) ||
        !finitePositive(spec.lotStep) ||
        spec.maxLot < spec.minLot
      ) {
        return {
          ok: false,
          error: 'INVALID_VOLUME_SPEC',
          reasonAr: 'مواصفات حجم العقد غير صالحة.'
        };
      }

      const value = Number(lots);

      if (
        value < spec.minLot - 1e-10 ||
        value > spec.maxLot + 1e-10
      ) {
        return {
          ok: false,
          error: 'VOLUME_OUT_OF_RANGE',
          reasonAr: 'حجم اللوت خارج الحدود المسموح بها للرمز.'
        };
      }

      const steps = (value - spec.minLot) / spec.lotStep;

      if (Math.abs(steps - Math.round(steps)) > 1e-7) {
        return {
          ok: false,
          error: 'VOLUME_STEP_INVALID',
          reasonAr: 'حجم اللوت لا يطابق خطوة الحجم التي يحددها الوسيط.'
        };
      }

      return {
        ok: true,
        spec
      };
    }

    function validateStops(
      side,
      referencePrice,
      stopLoss,
      takeProfit,
      requireStopLoss
    ) {
      const ref = Number(referencePrice);

      const sl =
        stopLoss === undefined ||
        stopLoss === null ||
        stopLoss === ''
          ? null
          : Number(stopLoss);

      const tp =
        takeProfit === undefined ||
        takeProfit === null ||
        takeProfit === ''
          ? null
          : Number(takeProfit);

      if (!finitePositive(ref)) {
        return {
          ok: false,
          error: 'REFERENCE_PRICE_REQUIRED',
          reasonAr: 'سعر الدخول/المرجع غير صالح.'
        };
      }

      if (requireStopLoss && !finitePositive(sl)) {
        return {
          ok: false,
          error: 'STOP_LOSS_REQUIRED',
          reasonAr: 'وقف الخسارة (SL) إلزامي.'
        };
      }

      if (sl !== null && !finitePositive(sl)) {
        return {
          ok: false,
          error: 'INVALID_STOP_LOSS',
          reasonAr: 'قيمة وقف الخسارة غير صالحة.'
        };
      }

      if (tp !== null && !finitePositive(tp)) {
        return {
          ok: false,
          error: 'INVALID_TAKE_PROFIT',
          reasonAr: 'قيمة جني الأرباح غير صالحة.'
        };
      }

      if (side === 'BUY') {
        if (sl !== null && sl >= ref) {
          return {
            ok: false,
            error: 'STOP_LOSS_DIRECTION_INVALID',
            reasonAr: 'في صفقة BUY يجب أن يكون وقف الخسارة أقل من سعر الدخول.'
          };
        }

        if (tp !== null && tp <= ref) {
          return {
            ok: false,
            error: 'TAKE_PROFIT_DIRECTION_INVALID',
            reasonAr: 'في صفقة BUY يجب أن يكون الهدف أعلى من سعر الدخول.'
          };
        }

      } else if (side === 'SELL') {
        if (sl !== null && sl <= ref) {
          return {
            ok: false,
            error: 'STOP_LOSS_DIRECTION_INVALID',
            reasonAr: 'في صفقة SELL يجب أن يكون وقف الخسارة أعلى من سعر الدخول.'
          };
        }

        if (tp !== null && tp >= ref) {
          return {
            ok: false,
            error: 'TAKE_PROFIT_DIRECTION_INVALID',
            reasonAr: 'في صفقة SELL يجب أن يكون الهدف أقل من سعر الدخول.'
          };
        }

      } else {
        return {
          ok: false,
          error: 'INVALID_SIDE',
          reasonAr: 'اتجاه الصفقة يجب أن يكون BUY أو SELL.'
        };
      }

      return {
        ok: true,
        stopLoss: sl,
        takeProfit: tp
      };
    }

    function validateDataFreshness(order, isLive) {
      if (
        !order ||
        order.dataAvailable !== true ||
        order.dataStale === true
      ) {
        return {
          ok: false,
          error: 'DATA_UNAVAILABLE',
          reasonAr: 'تم حظر الأمر: بيانات السوق غير متاحة أو معلّمة بأنها متأخرة.'
        };
      }

      const suppliedTimestamp =
        order.quoteTimestamp !== undefined
          ? order.quoteTimestamp
          : order.dataTimestamp !== undefined
            ? order.dataTimestamp
            : order.timestamp;

      if (
        suppliedTimestamp === undefined ||
        suppliedTimestamp === null ||
        suppliedTimestamp === ''
      ) {
        if (isLive || opts.requirePaperQuoteTimestamp) {
          return {
            ok: false,
            error: 'QUOTE_TIMESTAMP_REQUIRED',
            reasonAr: 'لا يمكن التحقق من حداثة السعر دون طابع زمني موثوق.'
          };
        }

        return { ok: true };
      }

      const timestamp = parseTimestamp(suppliedTimestamp);

      if (!Number.isFinite(timestamp)) {
        return {
          ok: false,
          error: 'QUOTE_TIMESTAMP_INVALID',
          reasonAr: 'الطابع الزمني للسعر غير صالح.'
        };
      }

      const age = now() - timestamp;

      if (
        age < -Number(opts.maxFutureClockSkewMs) ||
        age > maxPriceAgeMs
      ) {
        return {
          ok: false,
          error: 'DATA_STALE',
          reasonAr: 'تم حظر الأمر لأن سعر السوق قديم أو يحمل توقيتاً مستقبلياً غير منطقي.'
        };
      }

      return {
        ok: true,
        timestamp
      };
    }

    function armLiveMode(confirmation) {
      const c = confirmation || {};

      const phrase = String(
        c.confirmationPhrase || ''
      ).trim().toUpperCase();

      if (phrase !== 'LIVE') {
        return {
          ok: false,
          error: 'CONFIRMATION_PHRASE_REQUIRED',
          reasonAr: 'يجب كتابة كلمة LIVE صراحةً.'
        };
      }

      if (
        c.riskAcknowledged !== true ||
        c.safetyChecklistPassed !== true
      ) {
        return {
          ok: false,
          error: 'SAFETY_CHECKS_INCOMPLETE',
          reasonAr: 'يجب تأكيد فهم المخاطر واكتمال قائمة الأمان.'
        };
      }

      // يجب أن يصدر هذا التصريح من الخادم بعد فحص
      // حساب MT5 الحقيقي والاتصال الفعلي.
      const auth =
        c.serverAuthorization ||
        c.authorization ||
        {};

      const token = String(
        auth.token || auth.confirmationToken || ''
      ).trim();

      const accountMode = String(
        auth.accountMode || auth.account_mode || ''
      ).toUpperCase();

      const accountLogin = String(
        auth.accountLogin || auth.account_login || ''
      ).trim();

      const bridgeUrl = String(
        auth.bridgeUrl || auth.bridge_url || ''
      );

      const expiresAt = parseTimestamp(
        auth.expiresAt || auth.expires_at
      );

      const tokenLifetime = expiresAt - now();

      if (
        !token ||
        !accountLogin ||
        accountMode !== 'REAL' ||
        auth.serverVerified !== true ||
        auth.accountVerified !== true ||
        auth.bridgeVerified !== true ||
        auth.oneTime !== true ||
        !Array.isArray(auth.allowedSymbols) ||
        auth.allowedSymbols.length === 0 ||
        !auth.symbolSpecs ||
        typeof auth.symbolSpecs !== 'object' ||
        !/^https:\/\//i.test(bridgeUrl) ||
        !Number.isFinite(expiresAt) ||
        tokenLifetime <= 0 ||
        tokenLifetime > 60000
      ) {
        return {
          ok: false,
          error: 'SERVER_LIVE_AUTHORIZATION_INVALID',
          reasonAr: 'رفض التفعيل: يلزم تصريح خادمي صالح لمرة واحدة، واتصال HTTPS موثق، وحساب MT5 حقيقي تم التحقق منه.'
        };
      }

      state.mode = TRADING_MODE.LIVE_TRADING;
      state.liveTradingArmed = true;
      state.liveArmedAt = isoNow();

      const copiedSymbolSpecs = Object.create(null);

      Object.keys(auth.symbolSpecs).forEach((rawSymbol) => {
        const spec = auth.symbolSpecs[rawSymbol];

        if (spec && typeof spec === 'object') {
          copiedSymbolSpecs[normalizedSymbol(rawSymbol)] =
            Object.assign({}, spec);
        }
      });

      state.liveAuthorization = {
        token,
        accountLogin,
        accountMode,
        bridgeUrl,

        allowedSymbols: auth.allowedSymbols.map(normalizedSymbol),

        symbolSpecs: copiedSymbolSpecs,

        expiresAt,
        used: false
      };

      return {
        ok: true,
        mode: state.mode,
        liveTradingEnabled: true,
        authorizationExpiresAt: new Date(expiresAt).toISOString(),
        armedAt: state.liveArmedAt,
        messageAr: 'تم قبول تصريح الخادم لهذه الجلسة. سيُستهلك التصريح عند تجهيز أمر واحد فقط.'
      };
    }

    function prepareLiveOrder(order) {
      if (!isLiveTradingAllowed()) {
        if (
          state.liveAuthorization &&
          state.liveAuthorization.expiresAt <= now()
        ) {
          disarmLiveMode();
        }

        return {
          ok: false,
          blocked: true,
          error: 'LIVE_TRADING_NOT_ARMED',
          reasonAr: 'التداول الحقيقي غير مفعّل أو انتهت صلاحية تصريح الخادم.'
        };
      }

      const o = order || {};

      const freshness = validateDataFreshness(o, true);

      if (!freshness.ok) {
        return Object.assign(
          { ok: false, blocked: true },
          freshness
        );
      }

      const side = String(o.side || '').trim().toUpperCase();
      const symbol = normalizedSymbol(o.symbol);

      const lots = Number(
        o.lots !== undefined ? o.lots : o.volume
      );

      const referencePrice = Number(
        o.referencePrice !== undefined
          ? o.referencePrice
          : o.entryPrice
      );

      const auth = state.liveAuthorization;

      const brokerSpec =
        auth &&
        auth.symbolSpecs &&
        auth.symbolSpecs[symbol];

      const allowedSymbols = auth
        ? auth.allowedSymbols
        : [];

      if (!allowedSymbols.includes(symbol)) {
        return {
          ok: false,
          blocked: true,
          error: 'SYMBOL_NOT_ALLOWED',
          reasonAr: 'الرمز غير موجود ضمن قائمة الرموز التي أجازها خادم MT5.'
        };
      }

      if (
        !brokerSpec ||
        !finitePositive(
          brokerSpec.minLot !== undefined
            ? brokerSpec.minLot
            : brokerSpec.volumeMin
        ) ||
        !finitePositive(
          brokerSpec.maxLot !== undefined
            ? brokerSpec.maxLot
            : brokerSpec.volumeMax
        ) ||
        !finitePositive(
          brokerSpec.lotStep !== undefined
            ? brokerSpec.lotStep
            : brokerSpec.volumeStep
        )
      ) {
        return {
          ok: false,
          blocked: true,
          error: 'BROKER_SYMBOL_SPEC_REQUIRED',
          reasonAr: 'لا توجد مواصفات حجم عقد موثقة لهذا الرمز من خادم الوسيط.'
        };
      }

      const volumeCheck = validateLots(
        symbol,
        lots,
        brokerSpec
      );

      if (!volumeCheck.ok) {
        return Object.assign(
          { ok: false, blocked: true },
          volumeCheck
        );
      }

      const stops = validateStops(
        side,
        referencePrice,
        o.stopLoss,
        o.takeProfit,
        true
      );

      if (!stops.ok) {
        return Object.assign(
          { ok: false, blocked: true },
          stops
        );
      }

      if (
        !auth ||
        auth.accountMode !== 'REAL' ||
        auth.expiresAt <= now()
      ) {
        disarmLiveMode();

        return {
          ok: false,
          blocked: true,
          error: 'LIVE_AUTHORIZATION_EXPIRED',
          reasonAr: 'انتهت صلاحية تصريح التداول الحقيقي.'
        };
      }

      const payload = {
        symbol,
        side,
        volume: lots,

        reference_price: referencePrice,
        stop_loss: stops.stopLoss,
        take_profit: stops.takeProfit,

        account_mode: 'REAL',
        account_login: auth.accountLogin,

        user_explicit_live_approval: true,

        confirmation_token: auth.token,

        quote_timestamp: new Date(
          freshness.timestamp
        ).toISOString()
      };

      // التصريح الواحد يسمح بتجهيز أمر واحد فقط.
      // الخادم يجب أن يتحقق من الرمز ويستهلكه ذرياً.
      auth.used = true;
      disarmLiveMode();

      return {
        ok: true,
        blocked: false,
        preparedOnly: true,
        payload,
        messageAr: 'تم تجهيز الأمر فقط. لم تُرسل صفقة إلى MT5 من هذه الوحدة.'
      };
    }

    // توافق مع الاسم القديم.
    // هذه الدالة لا تنفذ أمراً لدى الوسيط.
    function sendLiveOrder(order) {
      return prepareLiveOrder(order);
    }

    function getStatus(currentPriceMap) {
      ingestPriceMap(currentPriceMap);

      ensureDailyWindow();

      const snapshot = getUnrealizedSnapshot();
      const daily = getDailyMetrics(snapshot);

      const enriched = snapshot.positions.map((item) => {
        return Object.assign({}, item.position, {
          currentPrice: item.quote
            ? item.quote.price
            : null,

          quoteTimestamp: item.quote
            ? new Date(item.quote.timestamp).toISOString()
            : null,

          unrealizedPnL: item.pnl
        });
      });

      const totalUnrealizedPnL = snapshot.complete
        ? snapshot.total
        : null;

      return {
        mode: state.mode,

        liveTradingEnabled: isLiveTradingAllowed(),
        liveArmedAt: state.liveArmedAt,

        initialBalance: state.initialBalance,
        balance: state.balance,

        equity:
          totalUnrealizedPnL === null
            ? null
            : state.balance + totalUnrealizedPnL,

        unrealizedPnL: totalUnrealizedPnL,

        priceValuationComplete: snapshot.complete,

        dailyRealizedPnL: state.dailyRealizedPnL,
        dailyStartBalance: daily.dailyStartBalance,

        dailyPnL: daily.dailyPnL,

        dailyLossLimitPercent: daily.dailyLossLimitPercent,
        dailyLossLimitAmount: daily.dailyLossLimitAmount,

        dailyRiskReliable: daily.dailyRiskReliable,
        dailyLossBreached: daily.dailyLossBreached,

        dayKey: daily.dayKey,

        openPositions: enriched,

        closedTradesCount: state.closedTrades.length,
        closedTrades: state.closedTrades.slice(-20)
      };
    }

    function openPaperTrade(order) {
      const o = order || {};

      if (
        o.isLive === true ||
        o.accountType === 'LIVE' ||
        o.accountType === 'REAL'
      ) {
        return prepareLiveOrder(o);
      }

      const freshness = validateDataFreshness(o, false);

      if (!freshness.ok) {
        return freshness;
      }

      const side = String(o.side || '').trim().toUpperCase();

      const symbol = normalizedSymbol(o.symbol);

      const entryPrice = Number(o.entryPrice);
      const lots = Number(o.lots);

      const contractSize = Number(
        o.contractSize !== undefined
          ? o.contractSize
          : opts.contractSize
      );

      const stopLoss = o.stopLoss;
      const takeProfit = o.takeProfit;

      if (side !== 'BUY' && side !== 'SELL') {
        return {
          ok: false,
          error: 'INVALID_SIDE',
          reasonAr: 'اتجاه الصفقة يجب أن يكون BUY أو SELL.'
        };
      }

      if (
        !finitePositive(entryPrice) ||
        !finitePositive(contractSize)
      ) {
        return {
          ok: false,
          error: 'INVALID_PARAMS',
          reasonAr: 'سعر الدخول أو حجم العقد غير صالح.'
        };
      }

      const volumeCheck = validateLots(
        symbol,
        lots,
        o.symbolSpec
      );

      if (!volumeCheck.ok) {
        return volumeCheck;
      }

      const stops = validateStops(
        side,
        entryPrice,
        stopLoss,
        takeProfit,
        o.requireStopLoss === false
          ? false
          : opts.requireStopLoss
      );

      if (!stops.ok) {
        return stops;
      }

      ensureDailyWindow();

      const snapshot = getUnrealizedSnapshot();
      const daily = getDailyMetrics(snapshot);

      if (
        !daily.dailyRiskReliable ||
        daily.dailyPnL === null
      ) {
        return {
          ok: false,
          error: 'DAILY_RISK_UNAVAILABLE',
          reasonAr: 'تعذر تقييم جميع المراكز المفتوحة بأسعار حديثة؛ تم إيقاف فتح صفقات جديدة حفاظاً على الحساب.'
        };
      }

      if (daily.dailyLossBreached) {
        return {
          ok: false,
          error: 'DAILY_LOSS_LIMIT',
          reasonAr: 'تم بلوغ حد الخسارة اليومي بعد احتساب الربح والخسارة المحققة والعائمة.'
        };
      }

      // تسجيل سعر الدخول كسعر افتتاح مبدئي للمركز.
      // لا يتم تجديد توقيته عند مجرد قراءة السعر.
      const entryTimestamp = freshness.timestamp || now();

      lastKnownPrices[symbol] = {
        price: entryPrice,
        timestamp: entryTimestamp,
        explicitlyStale: false
      };

      const position = {
        id: 'PAPER-' + state.nextId++,

        symbol,
        side,

        entryPrice,
        lots,
        contractSize,

        stopLoss: stops.stopLoss,
        takeProfit: stops.takeProfit,

        openedAt: isoNow(),

        accountType: 'PAPER'
      };

      state.openPositions.push(position);

      return {
        ok: true,
        position
      };
    }

    function closePaperTrade(
      positionId,
      exitPrice,
      optionsClose
    ) {
      const cOpts = optionsClose || {};

      const freshness = validateDataFreshness(
        cOpts,
        false
      );

      if (!freshness.ok) {
        return Object.assign(
          { ok: false },
          freshness
        );
      }

      const index = state.openPositions.findIndex(
        (position) => position.id === positionId
      );

      if (index === -1) {
        return {
          ok: false,
          error: 'NOT_FOUND',
          reasonAr: 'الصفقة غير موجودة.'
        };
      }

      const price = Number(exitPrice);

      if (!finitePositive(price)) {
        return {
          ok: false,
          error: 'INVALID_EXIT_PRICE',
          reasonAr: 'سعر الإغلاق غير صالح.'
        };
      }

      // إنشاء خط الأساس اليومي قبل تسجيل سعر الإغلاق.
      ensureDailyWindow();

      if (!state.dailyRiskReliable) {
        state.dailyBaselineLocked = true;
      }

      const positionBeforeClose =
        state.openPositions[index];

      lastKnownPrices[positionBeforeClose.symbol] = {
        price,
        timestamp: now(),
        explicitlyStale: false
      };

      const position = state.openPositions.splice(index, 1)[0];

      const direction = position.side === 'BUY' ? 1 : -1;

      const pnl =
        (price - position.entryPrice) *
        direction *
        position.lots *
        position.contractSize;

      state.balance += pnl;
      state.dailyRealizedPnL += pnl;

      const trade = Object.assign({}, position, {
        exitPrice: price,
        closedAt: isoNow(),
        pnl
      });

      state.closedTrades.push(trade);

      return {
        ok: true,
        trade,
        balance: state.balance
      };
    }

    function resetDailyPnL() {
      // لا يسمح بتصفير حد الخسارة يدوياً في اليوم نفسه.
      const changed = ensureDailyWindow();

      const daily = getDailyMetrics();

      return {
        ok: changed,
        changed,

        dayKey: state.dayKey,

        dailyRealizedPnL: state.dailyRealizedPnL,

        dailyRiskReliable: daily.dailyRiskReliable,

        reasonAr: changed
          ? 'تم فتح دورة خسارة يومية جديدة وفق المنطقة الزمنية المحددة.'
          : 'لم يتم تصفير الخسارة يدوياً؛ يتم التصفير تلقائياً عند بداية يوم تداول جديد.'
      };
    }

    return {
      isLiveTradingAllowed,

      switchToPaperMode,

      armLiveMode,

      prepareLiveOrder,
      sendLiveOrder,

      getStatus,

      openPaperTrade,
      closePaperTrade,

      resetDailyPnL,

      updatePrices: function (priceMap) {
        ingestPriceMap(priceMap);

        ensureDailyWindow();

        return getStatus();
      }
    };
  }

  return {
    TRADING_MODE,
    createPaperAccount
  };
});
