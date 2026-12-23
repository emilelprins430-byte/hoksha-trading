(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HokshaPaper = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Dual-mode Trading Controller:
   *  - Default on EVERY launch: PAPER_TRADING (DEMO).
   *  - Separate LIVE_TRADING mode can ONLY be armed in-memory for the current
   *    session after explicit, independent user confirmation + connected MT5
   *    HTTPS bridge + completed safety checklist + typing "LIVE".
   *  - Never persists armed LIVE state across restarts.
   */
  const TRADING_MODE = Object.freeze({
    SIGNALS_ONLY: 'SIGNALS_ONLY',
    PAPER_TRADING: 'PAPER_TRADING',
    LIVE_TRADING: 'LIVE_TRADING'
  });

  function createPaperAccount(options) {
    const opts = options || {};
    const initialBalance = Number.isFinite(Number(opts.initialBalance)) && Number(opts.initialBalance) > 0
      ? Number(opts.initialBalance)
      : 10000;
    const dailyLossLimitPercent = Number.isFinite(Number(opts.dailyLossLimitPercent)) && Number(opts.dailyLossLimitPercent) > 0
      ? Number(opts.dailyLossLimitPercent)
      : 3;

    let lastKnownPrices = {};

    let state = {
      mode: TRADING_MODE.PAPER_TRADING,
      liveTradingArmed: false,
      liveConfirmationToken: null,
      liveArmedAt: null,
      initialBalance,
      balance: initialBalance,
      dailyLossLimitPercent,
      dailyRealizedPnL: 0,
      openPositions: [],
      closedTrades: [],
      nextId: 1
    };

    function isLiveTradingAllowed() {
      return state.mode === TRADING_MODE.LIVE_TRADING && state.liveTradingArmed === true && Boolean(state.liveConfirmationToken);
    }

    function switchToPaperMode() {
      state.mode = TRADING_MODE.PAPER_TRADING;
      state.liveTradingArmed = false;
      state.liveConfirmationToken = null;
      state.liveArmedAt = null;
      return {
        ok: true,
        mode: state.mode,
        liveTradingEnabled: false,
        messageAr: 'تم التبديل إلى الوضع التجريبي (PAPER / DEMO).'
      };
    }

    function armLiveMode(confirmation) {
      const c = confirmation || {};
      const phrase = String(c.confirmationPhrase || '').trim().toUpperCase();
      if (phrase !== 'LIVE') {
        return { ok: false, error: 'CONFIRMATION_PHRASE_REQUIRED', reasonAr: 'يجب كتابة كلمة LIVE صراحةً لتفعيل الوضع الحقيقي.' };
      }
      if (!c.riskAcknowledged || !c.safetyChecklistPassed || !c.mt5BridgeVerified) {
        return {
          ok: false,
          error: 'SAFETY_CHECKS_INCOMPLETE',
          reasonAr: 'يجب تأكيد جميع بنود الأمان والاتصال بجسر MT5 الموثق (HTTPS) قبل تفعيل التداول الحقيقي.'
        };
      }
      state.mode = TRADING_MODE.LIVE_TRADING;
      state.liveTradingArmed = true;
      state.liveArmedAt = new Date().toISOString();
      state.liveConfirmationToken = 'LIVE-CONFIRMED-' + Date.now();
      return {
        ok: true,
        mode: state.mode,
        liveTradingEnabled: true,
        confirmationToken: state.liveConfirmationToken,
        armedAt: state.liveArmedAt,
        messageAr: 'تم تفعيل وضع التداول الحقيقي لهذه الجلسة فقط بعد التأكيد الصريح.'
      };
    }

    function prepareLiveOrder(order) {
      if (!isLiveTradingAllowed()) {
        return {
          ok: false,
          blocked: true,
          error: 'LIVE_TRADING_NOT_ARMED',
          reasonAr: 'التداول الحقيقي غير مفعّل. اضغط زر التداول الحقيقي وأكمل تأكيد الأمان أولاً.'
        };
      }
      const o = order || {};
      if (!o.dataAvailable || o.dataStale) {
        return { ok: false, blocked: true, error: 'DATA_UNAVAILABLE', reasonAr: 'تم حظر الأمر الحقيقي: بيانات السوق مفقودة أو متأخرة.' };
      }
      const side = String(o.side || '').toUpperCase();
      const lots = Number(o.lots);
      if ((side !== 'BUY' && side !== 'SELL') || !Number.isFinite(lots) || lots <= 0) {
        return { ok: false, blocked: true, error: 'INVALID_PARAMS', reasonAr: 'بيانات الأمر الحقيقي غير صالحة.' };
      }
      if (!o.stopLoss || !Number.isFinite(Number(o.stopLoss)) || Number(o.stopLoss) <= 0) {
        return { ok: false, blocked: true, error: 'STOP_LOSS_REQUIRED', reasonAr: 'الأمر الحقيقي يتطلب وقف خسارة (SL) إلزامياً لحماية الحساب.' };
      }
      return {
        ok: true,
        blocked: false,
        payload: {
          symbol: String(o.symbol || 'XAU/USD'),
          side,
          volume: lots,
          stop_loss: Number(o.stopLoss),
          take_profit: o.takeProfit ? Number(o.takeProfit) : null,
          account_mode: 'LIVE',
          user_explicit_live_approval: true,
          safety_tests_passed: true,
          confirmation_token: state.liveConfirmationToken
        }
      };
    }

    // Backward-compatible alias
    function sendLiveOrder(order) {
      return prepareLiveOrder(order);
    }

    function getStatus(currentPriceMap) {
      let unrealizedPnL = 0;
      const prices = currentPriceMap || {};
      lastKnownPrices = Object.assign({}, lastKnownPrices, prices);
      const enriched = state.openPositions.map((pos) => {
        const px = prices[pos.symbol];
        let pnl = null;
        if (typeof px === 'number' && Number.isFinite(px)) {
          const dir = pos.side === 'BUY' ? 1 : -1;
          pnl = (px - pos.entryPrice) * dir * pos.lots * pos.contractSize;
          unrealizedPnL += pnl;
        }
        return Object.assign({}, pos, { currentPrice: px || null, unrealizedPnL: pnl });
      });

      const dailyLimitAmount = (state.initialBalance * state.dailyLossLimitPercent) / 100;
      return {
        mode: state.mode,
        liveTradingEnabled: isLiveTradingAllowed(),
        liveArmedAt: state.liveArmedAt,
        initialBalance: state.initialBalance,
        balance: state.balance,
        equity: state.balance + unrealizedPnL,
        unrealizedPnL,
        dailyRealizedPnL: state.dailyRealizedPnL,
        dailyLossLimitPercent: state.dailyLossLimitPercent,
        dailyLossLimitAmount: dailyLimitAmount,
        dailyLossBreached: state.dailyRealizedPnL + unrealizedPnL <= -dailyLimitAmount,
        openPositions: enriched,
        closedTradesCount: state.closedTrades.length,
        closedTrades: state.closedTrades.slice(-20)
      };
    }

    function openPaperTrade(order) {
      const o = order || {};
      if (o.isLive === true || o.accountType === 'LIVE' || o.accountType === 'REAL') {
        return prepareLiveOrder(o);
      }
      if (!o.dataAvailable || o.dataStale) {
        return {
          ok: false,
          error: 'DATA_UNAVAILABLE',
          reasonAr: 'لا يمكن فتح صفقة تجريبية بدون بيانات سعرية حديثة وحقيقية'
        };
      }
      const dailyLimitAmount = (state.initialBalance * state.dailyLossLimitPercent) / 100;
      const openFloatingPnL = state.openPositions.reduce((total, pos) => {
        const px = lastKnownPrices[pos.symbol];
        if (typeof px !== 'number' || !Number.isFinite(px)) return total;
        const direction = pos.side === 'BUY' ? 1 : -1;
        return total + (px - pos.entryPrice) * direction * pos.lots * pos.contractSize;
      }, 0);
      if (state.dailyRealizedPnL + openFloatingPnL <= -dailyLimitAmount) {
        return {
          ok: false,
          error: 'DAILY_LOSS_LIMIT',
          reasonAr: 'تم بلوغ حد الخسارة اليومي للحساب التجريبي — لا يمكن فتح صفقات جديدة'
        };
      }
      const side = String(o.side || '').toUpperCase();
      if (side !== 'BUY' && side !== 'SELL') {
        return { ok: false, error: 'INVALID_SIDE', reasonAr: 'اتجاه الصفقة يجب أن يكون BUY أو SELL' };
      }
      const entryPrice = Number(o.entryPrice);
      const lots = Number(o.lots);
      const contractSize = Number(o.contractSize);
      const stopLoss = o.stopLoss !== undefined && o.stopLoss !== null && o.stopLoss !== '' ? Number(o.stopLoss) : null;
      const takeProfit = o.takeProfit !== undefined && o.takeProfit !== null && o.takeProfit !== '' ? Number(o.takeProfit) : null;

      if (!Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(lots) || lots <= 0 || !Number.isFinite(contractSize) || contractSize <= 0) {
        return { ok: false, error: 'INVALID_PARAMS', reasonAr: 'بيانات الصفقة غير مكتملة أو غير صالحة' };
      }

      const pos = {
        id: 'PAPER-' + state.nextId++,
        symbol: String(o.symbol || 'XAU/USD'),
        side,
        entryPrice,
        lots,
        contractSize,
        stopLoss,
        takeProfit,
        openedAt: new Date().toISOString(),
        accountType: 'PAPER'
      };
      state.openPositions.push(pos);
      return { ok: true, position: pos };
    }

    function closePaperTrade(positionId, exitPrice, optionsClose) {
      const cOpts = optionsClose || {};
      if (!cOpts.dataAvailable) {
        return { ok: false, error: 'DATA_UNAVAILABLE', reasonAr: 'لا يوجد سعر إغلاق فعلي متاح' };
      }
      const idx = state.openPositions.findIndex((p) => p.id === positionId);
      if (idx === -1) {
        return { ok: false, error: 'NOT_FOUND', reasonAr: 'الصفقة غير موجودة' };
      }
      const px = Number(exitPrice);
      if (!Number.isFinite(px) || px <= 0) {
        return { ok: false, error: 'INVALID_EXIT_PRICE', reasonAr: 'سعر الإغلاق غير صالح' };
      }
      const pos = state.openPositions.splice(idx, 1)[0];
      const dir = pos.side === 'BUY' ? 1 : -1;
      const pnl = (px - pos.entryPrice) * dir * pos.lots * pos.contractSize;
      state.balance += pnl;
      state.dailyRealizedPnL += pnl;
      const closed = Object.assign({}, pos, {
        exitPrice: px,
        closedAt: new Date().toISOString(),
        pnl
      });
      state.closedTrades.push(closed);
      return { ok: true, trade: closed, balance: state.balance };
    }

    function resetDailyPnL() {
      state.dailyRealizedPnL = 0;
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
      resetDailyPnL
    };
  }

  return {
    TRADING_MODE,
    createPaperAccount
  };
});
