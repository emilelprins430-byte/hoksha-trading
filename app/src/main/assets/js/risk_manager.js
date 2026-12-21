(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HokshaRisk = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Risk Manager — instrument-aware, never assumes a fixed pip value,
   * never assumes leverage or margin without broker-supplied values,
   * blocks trades on missing/stale data or breached daily loss limit.
   */
  function calculatePosition(params) {
    const p = params || {};
    const instrument = p.instrument;
    const dataAvailable = Boolean(p.dataAvailable);
    const dataStale = Boolean(p.dataStale);
    const accountBalance = Number(p.accountBalance);
    const riskPercent = Number(p.riskPercent);
    const entryPrice = Number(p.entryPrice);
    const stopLoss = Number(p.stopLoss);
    const takeProfit = p.takeProfit !== undefined && p.takeProfit !== null && p.takeProfit !== ''
      ? Number(p.takeProfit)
      : null;
    const dailyRealizedPnL = Number(p.dailyRealizedPnL || 0);
    const dailyLossLimitPercent = Number(p.dailyLossLimitPercent);

    // Optional broker-provided values ONLY (never assumed!)
    const brokerLeverage = p.brokerLeverage !== undefined && p.brokerLeverage !== null && p.brokerLeverage !== ''
      ? Number(p.brokerLeverage)
      : null;
    const contractSizeOverride = p.contractSizeOverride !== undefined && p.contractSizeOverride !== null && p.contractSizeOverride !== ''
      ? Number(p.contractSizeOverride)
      : null;

    if (!dataAvailable || dataStale) {
      return {
        allowed: false,
        reasonAr: dataStale
          ? 'تم منع الصفقة: بيانات السوق قديمة أو متأخرة'
          : 'تم منع الصفقة: لا توجد بيانات سوق فعلية متاحة'
      };
    }

    if (!instrument || typeof instrument.pipSize !== 'number' || typeof instrument.contractSize !== 'number') {
      return {
        allowed: false,
        reasonAr: 'تم منع الصفقة: مواصفات الأداة المالية (حجم العقد / حجم النقطة) غير محددة'
      };
    }

    if (!Number.isFinite(accountBalance) || accountBalance <= 0) {
      return { allowed: false, reasonAr: 'رصيد الحساب غير صالح' };
    }
    if (!Number.isFinite(riskPercent) || riskPercent <= 0 || riskPercent > 20) {
      return { allowed: false, reasonAr: 'نسبة المخاطرة يجب أن تكون بين 0.01% و20%' };
    }
    if (!Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(stopLoss) || stopLoss <= 0) {
      return { allowed: false, reasonAr: 'سعر الدخول ووقف الخسارة يجب أن يكونا أكبر من صفر' };
    }
    if (entryPrice === stopLoss) {
      return { allowed: false, reasonAr: 'وقف الخسارة لا يمكن أن يساوي سعر الدخول' };
    }

    // Daily loss limit check
    let dailyLossLimitAmount = null;
    if (Number.isFinite(dailyLossLimitPercent) && dailyLossLimitPercent > 0) {
      dailyLossLimitAmount = (accountBalance * dailyLossLimitPercent) / 100;
      if (dailyRealizedPnL <= -dailyLossLimitAmount) {
        return {
          allowed: false,
          dailyLossBreached: true,
          dailyLossLimitAmount,
          reasonAr: `تم بلوغ حد الخسارة اليومي (${dailyLossLimitAmount.toFixed(2)}) — تم إيقاف الصفقات الجديدة اليوم`
        };
      }
    }

    const contractSize = Number.isFinite(contractSizeOverride) && contractSizeOverride > 0
      ? contractSizeOverride
      : instrument.contractSize;

    const side = stopLoss < entryPrice ? 'BUY' : 'SELL';
    const stopDistancePrice = Math.abs(entryPrice - stopLoss);
    const stopDistancePips = stopDistancePrice / instrument.pipSize;
    const riskAmount = (accountBalance * riskPercent) / 100;

    // Loss per 1.0 lot in quote currency (assumes quote currency matches account currency if USD)
    const lossPerLot = stopDistancePrice * contractSize;
    const pipValuePerLot = instrument.pipSize * contractSize;
    const lots = lossPerLot > 0 ? riskAmount / lossPerLot : 0;

    let riskReward = null;
    let rewardAmount = null;
    let tpDistancePips = null;
    if (takeProfit !== null && Number.isFinite(takeProfit) && takeProfit > 0) {
      const validTp = side === 'BUY' ? takeProfit > entryPrice : takeProfit < entryPrice;
      if (!validTp) {
        return {
          allowed: false,
          reasonAr: side === 'BUY'
            ? 'هدف جني الأرباح لصفقة BUY يجب أن يكون أعلى من سعر الدخول'
            : 'هدف جني الأرباح لصفقة SELL يجب أن يكون أدنى من سعر الدخول'
        };
      }
      const tpDist = Math.abs(takeProfit - entryPrice);
      tpDistancePips = tpDist / instrument.pipSize;
      riskReward = tpDist / stopDistancePrice;
      rewardAmount = riskAmount * riskReward;
    }

    // Do NOT assume leverage or margin unless explicitly supplied by broker
    let estimatedMargin = null;
    let marginNoteAr = 'لم تُفترض رافعة أو هامش — يتطلب إدخال بيانات الوسيط الفعلية';
    if (brokerLeverage !== null && Number.isFinite(brokerLeverage) && brokerLeverage > 0) {
      const notional = lots * contractSize * entryPrice;
      estimatedMargin = notional / brokerLeverage;
      marginNoteAr = `الهامش المحسوب بناءً على رافعة الوسيط المدخلة (1:${brokerLeverage})`;
    }

    return {
      allowed: true,
      symbol: instrument.symbol,
      side,
      entryPrice,
      stopLoss,
      takeProfit,
      stopDistancePrice,
      stopDistancePips,
      tpDistancePips,
      pipSize: instrument.pipSize,
      contractSize,
      pipValuePerLot,
      quoteCurrency: instrument.quoteCurrency,
      riskAmount,
      rewardAmount,
      riskReward,
      recommendedLots: Number(lots.toFixed(4)),
      dailyLossLimitAmount,
      dailyLossBreached: false,
      brokerLeverageProvided: brokerLeverage !== null && Number.isFinite(brokerLeverage) && brokerLeverage > 0,
      estimatedMargin,
      marginNoteAr
    };
  }

  return {
    calculatePosition
  };
});
