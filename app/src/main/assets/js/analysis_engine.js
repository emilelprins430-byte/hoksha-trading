(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HokshaAnalysis = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MIN_CANDLES_FOR_SIGNAL = 60;

  function isValidNumber(n) {
    return typeof n === 'number' && Number.isFinite(n);
  }

  function normalizeCandles(rawCandles) {
    if (!Array.isArray(rawCandles)) return [];
    const cleaned = [];
    for (let i = 0; i < rawCandles.length; i++) {
      const c = rawCandles[i];
      if (!c) continue;
      const open = Number(c.open);
      const high = Number(c.high);
      const low = Number(c.low);
      const close = Number(c.close);
      const volume = c.volume === undefined || c.volume === null ? 0 : Number(c.volume);
      const time = c.time !== undefined ? c.time : c.datetime;
      if (
        !isValidNumber(open) ||
        !isValidNumber(high) ||
        !isValidNumber(low) ||
        !isValidNumber(close) ||
        high < low ||
        open <= 0 ||
        close <= 0
      ) {
        continue;
      }
      cleaned.push({ time, open, high, low, close, volume: isValidNumber(volume) ? volume : 0 });
    }
    return cleaned;
  }

  // ===== EMA =====
  function calcEMA(values, period) {
    const out = new Array(values.length).fill(null);
    if (!Array.isArray(values) || values.length < period || period <= 0) return out;
    let sum = 0;
    for (let i = 0; i < period; i++) {
      if (!isValidNumber(values[i])) return out;
      sum += values[i];
    }
    let prev = sum / period;
    out[period - 1] = prev;
    const k = 2 / (period + 1);
    for (let i = period; i < values.length; i++) {
      if (!isValidNumber(values[i])) {
        out[i] = null;
        continue;
      }
      prev = values[i] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }

  // ===== RSI 14 (Wilder) =====
  function calcRSI(closes, period = 14) {
    const out = new Array(closes.length).fill(null);
    if (!Array.isArray(closes) || closes.length <= period || period <= 0) return out;
    let gainSum = 0;
    let lossSum = 0;
    for (let i = 1; i <= period; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff >= 0) gainSum += diff;
      else lossSum += Math.abs(diff);
    }
    let avgGain = gainSum / period;
    let avgLoss = lossSum / period;
    out[period] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
    for (let i = period + 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? Math.abs(diff) : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
    }
    return out;
  }

  // ===== MACD (12, 26, 9) =====
  function calcMACD(closes, fastPeriod = 12, slowPeriod = 26, signalPeriod = 9) {
    const len = closes.length;
    const macdLine = new Array(len).fill(null);
    const signalLine = new Array(len).fill(null);
    const histogram = new Array(len).fill(null);
    if (len < slowPeriod + signalPeriod) {
      return { macdLine, signalLine, histogram };
    }
    const fast = calcEMA(closes, fastPeriod);
    const slow = calcEMA(closes, slowPeriod);
    const validMacd = [];
    const validIdx = [];
    for (let i = 0; i < len; i++) {
      if (isValidNumber(fast[i]) && isValidNumber(slow[i])) {
        macdLine[i] = fast[i] - slow[i];
        validMacd.push(macdLine[i]);
        validIdx.push(i);
      }
    }
    const sig = calcEMA(validMacd, signalPeriod);
    for (let j = 0; j < sig.length; j++) {
      if (isValidNumber(sig[j])) {
        const idx = validIdx[j];
        signalLine[idx] = sig[j];
        histogram[idx] = macdLine[idx] - sig[j];
      }
    }
    return { macdLine, signalLine, histogram };
  }

  // ===== ATR 14 (Wilder) =====
  function calcATR(candles, period = 14) {
    const out = new Array(candles.length).fill(null);
    if (!Array.isArray(candles) || candles.length <= period || period <= 0) return out;
    const tr = new Array(candles.length).fill(0);
    tr[0] = candles[0].high - candles[0].low;
    for (let i = 1; i < candles.length; i++) {
      const h = candles[i].high;
      const l = candles[i].low;
      const pc = candles[i - 1].close;
      tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    }
    let sum = 0;
    for (let i = 1; i <= period; i++) sum += tr[i];
    let atr = sum / period;
    out[period] = atr;
    for (let i = period + 1; i < candles.length; i++) {
      atr = (atr * (period - 1) + tr[i]) / period;
      out[i] = atr;
    }
    return out;
  }

  // ===== ADX 14 (Wilder) =====
  function calcADX(candles, period = 14) {
    const len = candles.length;
    const adx = new Array(len).fill(null);
    const plusDI = new Array(len).fill(null);
    const minusDI = new Array(len).fill(null);
    if (len <= period * 2) return { adx, plusDI, minusDI };

    const tr = new Array(len).fill(0);
    const dmPlus = new Array(len).fill(0);
    const dmMinus = new Array(len).fill(0);
    for (let i = 1; i < len; i++) {
      const upMove = candles[i].high - candles[i - 1].high;
      const downMove = candles[i - 1].low - candles[i].low;
      dmPlus[i] = upMove > downMove && upMove > 0 ? upMove : 0;
      dmMinus[i] = downMove > upMove && downMove > 0 ? downMove : 0;
      tr[i] = Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - candles[i - 1].close),
        Math.abs(candles[i].low - candles[i - 1].close)
      );
    }

    let trSmooth = 0;
    let pSmooth = 0;
    let mSmooth = 0;
    for (let i = 1; i <= period; i++) {
      trSmooth += tr[i];
      pSmooth += dmPlus[i];
      mSmooth += dmMinus[i];
    }

    const dx = new Array(len).fill(null);
    for (let i = period; i < len; i++) {
      if (i > period) {
        trSmooth = trSmooth - trSmooth / period + tr[i];
        pSmooth = pSmooth - pSmooth / period + dmPlus[i];
        mSmooth = mSmooth - mSmooth / period + dmMinus[i];
      }
      if (trSmooth > 0) {
        plusDI[i] = (pSmooth / trSmooth) * 100;
        minusDI[i] = (mSmooth / trSmooth) * 100;
        const diSum = plusDI[i] + minusDI[i];
        dx[i] = diSum > 0 ? (Math.abs(plusDI[i] - minusDI[i]) / diSum) * 100 : 0;
      } else {
        plusDI[i] = 0;
        minusDI[i] = 0;
        dx[i] = 0;
      }
    }

    let dxSum = 0;
    let count = 0;
    let startIdx = period * 2 - 1;
    for (let i = period; i <= startIdx; i++) {
      if (isValidNumber(dx[i])) {
        dxSum += dx[i];
        count++;
      }
    }
    if (count === period) {
      let prevAdx = dxSum / period;
      adx[startIdx] = prevAdx;
      for (let i = startIdx + 1; i < len; i++) {
        if (isValidNumber(dx[i])) {
          prevAdx = (prevAdx * (period - 1) + dx[i]) / period;
          adx[i] = prevAdx;
        }
      }
    }
    return { adx, plusDI, minusDI };
  }

  // ===== Bollinger Bands (20, 2) =====
  function calcBollingerBands(closes, period = 20, stdMult = 2) {
    const len = closes.length;
    const upper = new Array(len).fill(null);
    const middle = new Array(len).fill(null);
    const lower = new Array(len).fill(null);
    const bandwidth = new Array(len).fill(null);
    if (len < period) return { upper, middle, lower, bandwidth };

    for (let i = period - 1; i < len; i++) {
      let sum = 0;
      for (let j = i - period + 1; j <= i; j++) sum += closes[j];
      const mean = sum / period;
      let sq = 0;
      for (let j = i - period + 1; j <= i; j++) {
        const d = closes[j] - mean;
        sq += d * d;
      }
      const sd = Math.sqrt(sq / period);
      middle[i] = mean;
      upper[i] = mean + stdMult * sd;
      lower[i] = mean - stdMult * sd;
      bandwidth[i] = mean !== 0 ? (upper[i] - lower[i]) / mean : null;
    }
    return { upper, middle, lower, bandwidth };
  }

  // ===== Candlestick Pattern Detection =====
  function detectCandlestickPatterns(candles) {
    const patterns = [];
    if (candles.length < 3) return patterns;
    const c = candles[candles.length - 1];
    const p = candles[candles.length - 2];
    const p2 = candles[candles.length - 3];

    const body = Math.abs(c.close - c.open);
    const range = Math.max(c.high - c.low, 1e-9);
    const upperWick = c.high - Math.max(c.open, c.close);
    const lowerWick = Math.min(c.open, c.close) - c.low;

    const pBody = Math.abs(p.close - p.open);
    const pBull = p.close > p.open;
    const pBear = p.close < p.open;
    const cBull = c.close > c.open;
    const cBear = c.close < c.open;

    if (body <= range * 0.12) {
      patterns.push({ name: 'Doji', direction: 'NEUTRAL', labelAr: 'دوجي (حيرة)' });
    }
    if (lowerWick >= body * 2 && upperWick <= range * 0.25 && body > 0) {
      patterns.push({ name: 'Bullish Pin Bar', direction: 'BULLISH', labelAr: 'بن بار / مطرقة صاعدة' });
    }
    if (upperWick >= body * 2 && lowerWick <= range * 0.25 && body > 0) {
      patterns.push({ name: 'Bearish Pin Bar', direction: 'BEARISH', labelAr: 'بن بار / شهاب هابط' });
    }
    if (pBear && cBull && c.close >= p.open && c.open <= p.close && body > pBody) {
      patterns.push({ name: 'Bullish Engulfing', direction: 'BULLISH', labelAr: 'ابتلاع شرائي' });
    }
    if (pBull && cBear && c.open >= p.close && c.close <= p.open && body > pBody) {
      patterns.push({ name: 'Bearish Engulfing', direction: 'BEARISH', labelAr: 'ابتلاع بيعي' });
    }
    if (
      p2.close < p2.open &&
      Math.abs(p.close - p.open) < Math.abs(p2.close - p2.open) * 0.4 &&
      cBull &&
      c.close > (p2.open + p2.close) / 2
    ) {
      patterns.push({ name: 'Morning Star', direction: 'BULLISH', labelAr: 'نجمة الصباح' });
    }
    if (
      p2.close > p2.open &&
      Math.abs(p.close - p.open) < Math.abs(p2.close - p2.open) * 0.4 &&
      cBear &&
      c.close < (p2.open + p2.close) / 2
    ) {
      patterns.push({ name: 'Evening Star', direction: 'BEARISH', labelAr: 'نجمة المساء' });
    }
    return patterns;
  }

  // ===== Swing Points + BOS / CHOCH =====
  function detectMarketStructure(candles, lookback = 3) {
    const swingsHigh = [];
    const swingsLow = [];
    for (let i = lookback; i < candles.length - lookback; i++) {
      let isHigh = true;
      let isLow = true;
      for (let j = i - lookback; j <= i + lookback; j++) {
        if (j === i) continue;
        if (candles[j].high >= candles[i].high) isHigh = false;
        if (candles[j].low <= candles[i].low) isLow = false;
      }
      if (isHigh) swingsHigh.push({ index: i, price: candles[i].high, time: candles[i].time });
      if (isLow) swingsLow.push({ index: i, price: candles[i].low, time: candles[i].time });
    }

    let trend = 'RANGE';
    if (swingsHigh.length >= 2 && swingsLow.length >= 2) {
      const h1 = swingsHigh[swingsHigh.length - 2].price;
      const h2 = swingsHigh[swingsHigh.length - 1].price;
      const l1 = swingsLow[swingsLow.length - 2].price;
      const l2 = swingsLow[swingsLow.length - 1].price;
      if (h2 > h1 && l2 > l1) trend = 'BULLISH';
      else if (h2 < h1 && l2 < l1) trend = 'BEARISH';
    }

    let bos = null;
    let choch = null;
    const lastClose = candles.length ? candles[candles.length - 1].close : null;
    if (lastClose !== null && swingsHigh.length >= 1 && swingsLow.length >= 1) {
      const lastHigh = swingsHigh[swingsHigh.length - 1];
      const lastLow = swingsLow[swingsLow.length - 1];
      if (lastClose > lastHigh.price) {
        if (trend === 'BEARISH') {
          choch = { type: 'BULLISH_CHOCH', level: lastHigh.price, labelAr: 'CHOCH صاعد (تغير هيكل)' };
        } else {
          bos = { type: 'BULLISH_BOS', level: lastHigh.price, labelAr: 'BOS صاعد (كسر هيكل)' };
        }
      } else if (lastClose < lastLow.price) {
        if (trend === 'BULLISH') {
          choch = { type: 'BEARISH_CHOCH', level: lastLow.price, labelAr: 'CHOCH هابط (تغير هيكل)' };
        } else {
          bos = { type: 'BEARISH_BOS', level: lastLow.price, labelAr: 'BOS هابط (كسر هيكل)' };
        }
      }
    }

    return {
      trend,
      lastSwingHigh: swingsHigh.length ? swingsHigh[swingsHigh.length - 1] : null,
      lastSwingLow: swingsLow.length ? swingsLow[swingsLow.length - 1] : null,
      bos,
      choch
    };
  }

  // ===== FVG (Fair Value Gap) =====
  function detectFVG(candles, maxLookback = 25) {
    const gaps = [];
    const start = Math.max(2, candles.length - maxLookback);
    for (let i = start; i < candles.length; i++) {
      const c1 = candles[i - 2];
      const c3 = candles[i];
      if (c3.low > c1.high) {
        gaps.push({
          type: 'BULLISH_FVG',
          low: c1.high,
          high: c3.low,
          index: i,
          time: c3.time,
          labelAr: 'فجوة قيمة عادلة صاعدة (FVG)'
        });
      } else if (c3.high < c1.low) {
        gaps.push({
          type: 'BEARISH_FVG',
          low: c3.high,
          high: c1.low,
          index: i,
          time: c3.time,
          labelAr: 'فجوة قيمة عادلة هابطة (FVG)'
        });
      }
    }
    return gaps.slice(-5);
  }

  // ===== Liquidity Sweep =====
  function detectLiquiditySweep(candles, lookback = 20) {
    if (candles.length < lookback + 2) return null;
    const last = candles[candles.length - 1];
    const windowCandles = candles.slice(candles.length - 1 - lookback, candles.length - 1);
    const prevHigh = Math.max(...windowCandles.map((c) => c.high));
    const prevLow = Math.min(...windowCandles.map((c) => c.low));

    if (last.high > prevHigh && last.close < prevHigh) {
      return {
        type: 'BEARISH_SWEEP',
        sweptLevel: prevHigh,
        wickExtreme: last.high,
        labelAr: 'سحب سيولة علوي (إشارة انعكاس هابط محتمل)'
      };
    }
    if (last.low < prevLow && last.close > prevLow) {
      return {
        type: 'BULLISH_SWEEP',
        sweptLevel: prevLow,
        wickExtreme: last.low,
        labelAr: 'سحب سيولة سفلي (إشارة انعكاس صاعد محتمل)'
      };
    }
    return null;
  }

  function lastValue(arr) {
    for (let i = arr.length - 1; i >= 0; i--) {
      if (isValidNumber(arr[i])) return arr[i];
    }
    return null;
  }

  /**
   * Full single-timeframe analysis.
   * Strict policy: Returns WAIT with strength=null whenever data is missing, stale, or insufficient.
   */
  function analyzeTimeframe(rawCandles, options) {
    const opts = options || {};
    const timeframe = opts.timeframe || '15m';
    const isStale = Boolean(opts.isStale);
    const candles = normalizeCandles(rawCandles);

    if (isStale) {
      return {
        timeframe,
        signal: 'WAIT',
        strength: null,
        trend: 'UNKNOWN',
        dataStatus: 'STALE',
        candleCount: candles.length,
        reasons: ['البيانات قديمة أو متأخرة — لا يتم إصدار إشارة'],
        indicators: null,
        patterns: [],
        structure: null,
        fvgs: [],
        liquiditySweep: null
      };
    }

    if (candles.length < MIN_CANDLES_FOR_SIGNAL) {
      return {
        timeframe,
        signal: 'WAIT',
        strength: null,
        trend: 'UNKNOWN',
        dataStatus: candles.length === 0 ? 'MISSING' : 'INSUFFICIENT',
        candleCount: candles.length,
        reasons: [
          `البيانات غير كافية للتحليل (${candles.length}/${MIN_CANDLES_FOR_SIGNAL} شمعة مطلوبة) — النتيجة WAIT`
        ],
        indicators: null,
        patterns: [],
        structure: null,
        fvgs: [],
        liquiditySweep: null
      };
    }

    const closes = candles.map((c) => c.close);
    const ema20Arr = calcEMA(closes, 20);
    const ema50Arr = calcEMA(closes, 50);
    const rsiArr = calcRSI(closes, 14);
    const macd = calcMACD(closes, 12, 26, 9);
    const atrArr = calcATR(candles, 14);
    const adxObj = calcADX(candles, 14);
    const bb = calcBollingerBands(closes, 20, 2);

    const ema20 = lastValue(ema20Arr);
    const ema50 = lastValue(ema50Arr);
    const rsi14 = lastValue(rsiArr);
    const macdVal = lastValue(macd.macdLine);
    const macdSig = lastValue(macd.signalLine);
    const macdHist = lastValue(macd.histogram);
    const atr14 = lastValue(atrArr);
    const adx14 = lastValue(adxObj.adx);
    const plusDI = lastValue(adxObj.plusDI);
    const minusDI = lastValue(adxObj.minusDI);
    const bbUpper = lastValue(bb.upper);
    const bbMiddle = lastValue(bb.middle);
    const bbLower = lastValue(bb.lower);
    const lastClose = closes[closes.length - 1];

    const patterns = detectCandlestickPatterns(candles);
    const structure = detectMarketStructure(candles);
    const fvgs = detectFVG(candles);
    const liquiditySweep = detectLiquiditySweep(candles);

    if (
      !isValidNumber(ema20) ||
      !isValidNumber(ema50) ||
      !isValidNumber(rsi14) ||
      !isValidNumber(macdHist) ||
      !isValidNumber(atr14)
    ) {
      return {
        timeframe,
        signal: 'WAIT',
        strength: null,
        trend: 'UNKNOWN',
        dataStatus: 'INCOMPLETE_INDICATORS',
        candleCount: candles.length,
        reasons: ['بعض المؤشرات الأساسية غير مكتملة الحساب — النتيجة WAIT'],
        indicators: null,
        patterns,
        structure,
        fvgs,
        liquiditySweep
      };
    }

    let bullScore = 0;
    let bearScore = 0;
    const reasons = [];

    // Trend via EMA 20 / 50
    let trend = 'SIDEWAYS';
    if (ema20 > ema50 && lastClose > ema20) {
      trend = 'BULLISH';
      bullScore += 22;
      reasons.push('EMA 20 أعلى من EMA 50 والسعر فوق المتوسط السريع');
    } else if (ema20 < ema50 && lastClose < ema20) {
      trend = 'BEARISH';
      bearScore += 22;
      reasons.push('EMA 20 أدنى من EMA 50 والسعر تحت المتوسط السريع');
    }

    // RSI 14
    if (rsi14 >= 52 && rsi14 <= 70) {
      bullScore += 16;
      reasons.push(`زخم RSI 14 إيجابي (${rsi14.toFixed(1)})`);
    } else if (rsi14 <= 48 && rsi14 >= 30) {
      bearScore += 16;
      reasons.push(`زخم RSI 14 سلبي (${rsi14.toFixed(1)})`);
    } else if (rsi14 > 75) {
      reasons.push(`RSI 14 في تشبع شرائي مرتفع (${rsi14.toFixed(1)})`);
    } else if (rsi14 < 25) {
      reasons.push(`RSI 14 في تشبع بيعي مرتفع (${rsi14.toFixed(1)})`);
    }

    // MACD
    if (macdVal > macdSig && macdHist > 0) {
      bullScore += 16;
      reasons.push('MACD أعلى من خط الإشارة مع هيستوجرام موجب');
    } else if (macdVal < macdSig && macdHist < 0) {
      bearScore += 16;
      reasons.push('MACD أدنى من خط الإشارة مع هيستوجرام سالب');
    }

    // ADX trend strength filter
    const strongTrend = isValidNumber(adx14) && adx14 >= 20;
    if (strongTrend) {
      if (plusDI > minusDI) {
        bullScore += 12;
        reasons.push(`قوة اتجاه ADX جيدة (${adx14.toFixed(1)}) مع +DI أعلى`);
      } else if (minusDI > plusDI) {
        bearScore += 12;
        reasons.push(`قوة اتجاه ADX جيدة (${adx14.toFixed(1)}) مع -DI أعلى`);
      }
    } else if (isValidNumber(adx14)) {
      reasons.push(`ADX ضعيف (${adx14.toFixed(1)}) — سوق عرضي نسبياً`);
    }

    // Structure BOS / CHOCH
    if (structure.bos) {
      if (structure.bos.type === 'BULLISH_BOS') bullScore += 14;
      if (structure.bos.type === 'BEARISH_BOS') bearScore += 14;
      reasons.push(structure.bos.labelAr);
    }
    if (structure.choch) {
      if (structure.choch.type === 'BULLISH_CHOCH') bullScore += 12;
      if (structure.choch.type === 'BEARISH_CHOCH') bearScore += 12;
      reasons.push(structure.choch.labelAr);
    }

    // FVG & Liquidity Sweep
    if (fvgs.length > 0) {
      const latestFvg = fvgs[fvgs.length - 1];
      if (latestFvg.type === 'BULLISH_FVG') bullScore += 8;
      if (latestFvg.type === 'BEARISH_FVG') bearScore += 8;
      reasons.push(latestFvg.labelAr);
    }
    if (liquiditySweep) {
      if (liquiditySweep.type === 'BULLISH_SWEEP') bullScore += 12;
      if (liquiditySweep.type === 'BEARISH_SWEEP') bearScore += 12;
      reasons.push(liquiditySweep.labelAr);
    }

    // Candlestick confirmation
    for (const pat of patterns) {
      if (pat.direction === 'BULLISH') bullScore += 6;
      if (pat.direction === 'BEARISH') bearScore += 6;
      reasons.push(`نموذج شمعة: ${pat.labelAr}`);
    }

    // Bollinger Bands positioning
    if (isValidNumber(bbMiddle)) {
      if (lastClose > bbMiddle && lastClose < bbUpper) bullScore += 4;
      if (lastClose < bbMiddle && lastClose > bbLower) bearScore += 4;
    }

    let signal = 'WAIT';
    let strength = null;
    const net = Math.abs(bullScore - bearScore);

    if (bullScore >= 58 && bullScore - bearScore >= 20 && strongTrend && rsi14 < 78) {
      signal = 'BUY';
      strength = Math.min(100, Math.round((bullScore / 100) * 100));
    } else if (bearScore >= 58 && bearScore - bullScore >= 20 && strongTrend && rsi14 > 22) {
      signal = 'SELL';
      strength = Math.min(100, Math.round((bearScore / 100) * 100));
    } else {
      signal = 'WAIT';
      strength = net > 0 ? Math.min(49, Math.round(net)) : 0;
      reasons.push('الشروط الكاملة للدخول غير متحققة — التوصية WAIT');
    }

    return {
      timeframe,
      signal,
      strength,
      trend,
      dataStatus: 'OK',
      candleCount: candles.length,
      lastClose,
      bullScore,
      bearScore,
      reasons,
      indicators: {
        ema20,
        ema50,
        rsi14,
        macd: macdVal,
        macdSignal: macdSig,
        macdHistogram: macdHist,
        atr14,
        adx14,
        plusDI,
        minusDI,
        bbUpper,
        bbMiddle,
        bbLower
      },
      patterns,
      structure,
      fvgs,
      liquiditySweep
    };
  }

  /**
   * Multi-timeframe synthesis across 5m, 15m, 1h, 4h.
   */
  function analyzeMultiTimeframe(candlesByTf, options) {
    const opts = options || {};
    const tfs = ['5m', '15m', '1h', '4h'];
    const weights = { '5m': 0.15, '15m': 0.25, '1h': 0.30, '4h': 0.30 };
    const perTf = {};
    let availableCount = 0;
    let buyWeight = 0;
    let sellWeight = 0;

    for (const tf of tfs) {
      const tfResult = analyzeTimeframe(candlesByTf ? candlesByTf[tf] : null, {
        timeframe: tf,
        isStale: Boolean(opts.staleByTf && opts.staleByTf[tf])
      });
      perTf[tf] = tfResult;
      if (tfResult.dataStatus === 'OK') {
        availableCount++;
        if (tfResult.signal === 'BUY') buyWeight += weights[tf];
        if (tfResult.signal === 'SELL') sellWeight += weights[tf];
      }
    }

    if (availableCount === 0) {
      return {
        signal: 'WAIT',
        strength: null,
        trend: 'UNKNOWN',
        dataStatus: 'MISSING',
        availableTimeframes: 0,
        summaryAr: 'لا توجد بيانات شموع كافية على أي إطار زمني — النتيجة WAIT',
        timeframes: perTf
      };
    }

    let signal = 'WAIT';
    let strength = null;
    if (buyWeight >= 0.55 && buyWeight > sellWeight + 0.2) {
      signal = 'BUY';
      strength = Math.min(100, Math.round(buyWeight * 100));
    } else if (sellWeight >= 0.55 && sellWeight > buyWeight + 0.2) {
      signal = 'SELL';
      strength = Math.min(100, Math.round(sellWeight * 100));
    }

    const htfTrend = perTf['4h'].dataStatus === 'OK'
      ? perTf['4h'].trend
      : perTf['1h'].dataStatus === 'OK'
        ? perTf['1h'].trend
        : 'UNKNOWN';

    return {
      signal,
      strength,
      trend: htfTrend,
      dataStatus: availableCount === tfs.length ? 'OK' : 'PARTIAL',
      availableTimeframes: availableCount,
      summaryAr:
        signal === 'WAIT'
          ? `لا يوجد توافق كافٍ بين الأطر الزمنية (${availableCount}/4 متاح) — النتيجة WAIT`
          : `إشارة ${signal} مدعومة بتوافق عدة أطر زمنية (${availableCount}/4 متاح)`,
      timeframes: perTf
    };
  }

  return {
    MIN_CANDLES_FOR_SIGNAL,
    normalizeCandles,
    calcEMA,
    calcRSI,
    calcMACD,
    calcATR,
    calcADX,
    calcBollingerBands,
    detectCandlestickPatterns,
    detectMarketStructure,
    detectFVG,
    detectLiquiditySweep,
    analyzeTimeframe,
    analyzeMultiTimeframe
  };
});
