(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HokshaRisk = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function reject(reason, extra) { return Object.assign({ allowed: false, reasonAr: reason }, extra || {}); }
  function calculatePosition(params) {
    var p = params || {};
    var inst = p.instrument;
    var balance = Number(p.accountBalance);
    var riskPct = Number(p.riskPercent);
    var entry = Number(p.entryPrice);
    var stop = Number(p.stopLoss);
    var target = p.takeProfit == null || p.takeProfit === '' ? null : Number(p.takeProfit);
    var side = String(p.side || (stop < entry ? 'BUY' : 'SELL')).toUpperCase();
    if (!p.dataAvailable || p.dataStale) return reject(p.dataStale ? 'تم منع الحساب: بيانات السوق قديمة.' : 'تم منع الحساب: لا توجد بيانات سوق فعلية.');
    if (!inst || !Number.isFinite(inst.pipSize) || inst.pipSize <= 0 || !Number.isFinite(inst.contractSize) || inst.contractSize <= 0) return reject('مواصفات العقد وحجم النقطة غير متاحة من مصدر موثوق.');
    if (!Number.isFinite(balance) || balance <= 0) return reject('رصيد الحساب غير صالح.');
    if (!Number.isFinite(riskPct) || riskPct < 0.01 || riskPct > 2) return reject('نسبة المخاطرة يجب أن تكون بين 0.01% و2%.');
    if (!Number.isFinite(entry) || entry <= 0 || !Number.isFinite(stop) || stop <= 0 || entry === stop) return reject('سعر الدخول ووقف الخسارة غير صالحين.');
    if (side !== 'BUY' && side !== 'SELL') return reject('اتجاه الصفقة غير صالح.');
    if ((side === 'BUY' && stop >= entry) || (side === 'SELL' && stop <= entry)) return reject('وقف الخسارة يقع في الجهة الخاطئة بالنسبة لاتجاه الصفقة.');
    if (target !== null && (!Number.isFinite(target) || target <= 0 || (side === 'BUY' && target <= entry) || (side === 'SELL' && target >= entry))) return reject('هدف جني الأرباح يجب أن يكون في اتجاه الربح الصحيح.');

    var accountCurrency = String(p.accountCurrency || inst.quoteCurrency || '').toUpperCase();
    var quoteCurrency = String(inst.quoteCurrency || '').toUpperCase();
    var quoteToAccount = quoteCurrency === accountCurrency ? 1 : Number(p.quoteToAccountRate);
    if (!Number.isFinite(quoteToAccount) || quoteToAccount <= 0) return reject('يلزم سعر تحويل موثوق من عملة تسعير الأداة إلى عملة الحساب قبل حساب اللوت.');

    var dailyLossLimitPct = Number(p.dailyLossLimitPercent);
    var dailyLossLimitAmount = Number.isFinite(dailyLossLimitPct) && dailyLossLimitPct > 0 ? balance * dailyLossLimitPct / 100 : null;
    var dailyPnl = Number(p.dailyRealizedPnL || 0) + Number(p.dailyUnrealizedPnL || 0);
    if (dailyLossLimitAmount !== null && dailyPnl <= -dailyLossLimitAmount) return reject('تم بلوغ حد الخسارة اليومية شاملاً الخسائر العائمة؛ تم حظر المخاطرة الجديدة.', { dailyLossBreached: true, dailyLossLimitAmount: dailyLossLimitAmount });

    var contractSize = Number(p.contractSizeOverride || inst.contractSize);
    if (!Number.isFinite(contractSize) || contractSize <= 0) return reject('حجم العقد غير صالح.');
    var stopDistance = Math.abs(entry - stop);
    var riskAmount = balance * riskPct / 100;
    var lossPerLot = stopDistance * contractSize * quoteToAccount;
    if (!Number.isFinite(lossPerLot) || lossPerLot <= 0) return reject('تعذر حساب الخسارة المتوقعة لكل لوت.');
    var rawLots = riskAmount / lossPerLot;

    var minLot = Number(p.volumeMin);
    var maxLot = Number(p.volumeMax);
    var step = Number(p.volumeStep);
    if (!Number.isFinite(step) || step <= 0) step = 0.01;
    if (!Number.isFinite(minLot) || minLot <= 0) minLot = step;
    if (!Number.isFinite(maxLot) || maxLot <= 0) maxLot = 100;
    var lots = Math.floor((rawLots + 1e-12) / step) * step;
    lots = Number(lots.toFixed(8));
    if (lots < minLot) return reject('حجم الصفقة الناتج أقل من الحد الأدنى للوسيط؛ لا ترفع اللوت تلقائياً لأنه سيزيد المخاطرة.', { rawLots: rawLots, minLot: minLot });
    if (lots > maxLot) lots = Math.floor(maxLot / step) * step;
    if (lots <= 0) return reject('حجم اللوت بعد التقريب غير صالح.');

    var rr = target === null ? null : Math.abs(target - entry) / stopDistance;
    var estimatedMargin = null;
    var marginNote = 'لم يتم تقدير الهامش دون قيمة هامش العقد التي يرسلها الوسيط.';
    if (Number.isFinite(Number(p.marginPerLot)) && Number(p.marginPerLot) > 0) {
      estimatedMargin = lots * Number(p.marginPerLot);
      marginNote = 'الهامش التقديري مبني على هامش اللوت الذي يرسله الوسيط.';
    }
    var actualRisk = lossPerLot * lots;
    return {
      allowed: true, symbol: inst.symbol, side: side, entryPrice: entry, stopLoss: stop, takeProfit: target,
      stopDistancePrice: stopDistance, stopDistancePips: stopDistance / inst.pipSize,
      pipSize: inst.pipSize, contractSize: contractSize, pipValuePerLot: inst.pipSize * contractSize * quoteToAccount,
      quoteCurrency: quoteCurrency, accountCurrency: accountCurrency, quoteToAccountRate: quoteToAccount,
      riskAmount: riskAmount, estimatedRiskAtRoundedVolume: actualRisk, riskReward: rr,
      rewardAmount: rr === null ? null : actualRisk * rr,
      recommendedLots: lots, rawLots: rawLots, volumeStep: step, volumeMin: minLot, volumeMax: maxLot,
      dailyLossLimitAmount: dailyLossLimitAmount, dailyLossBreached: false,
      estimatedMargin: estimatedMargin, marginNoteAr: marginNote
    };
  }
  return { calculatePosition: calculatePosition };
});
