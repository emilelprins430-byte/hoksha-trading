'use strict';

const assert = require('assert');
const path = require('path');

const assetsJs = path.join(__dirname, '..', 'app', 'src', 'main', 'assets', 'js');
const markets = require(path.join(assetsJs, 'market_registry.js'));
const analysis = require(path.join(assetsJs, 'analysis_engine.js'));
const risk = require(path.join(assetsJs, 'risk_manager.js'));
const paper = require(path.join(assetsJs, 'paper_trading.js'));
const provider = require(path.join(assetsJs, 'data_provider.js'));
const news = require(path.join(assetsJs, 'news_module.js'));

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

function makeDeterministicTrendCandles(count, start, step) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.4) * (Math.abs(step) * 0.8);
    const open = start + i * step + wave;
    const close = open + step * 0.85;
    const high = Math.max(open, close) + Math.abs(step) * 0.6;
    const low = Math.min(open, close) - Math.abs(step) * 0.5;
    out.push({ time: `2026-01-01T${String(Math.floor(i / 4) % 24).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}:00Z`, open, high, low, close, volume: 100 + i });
  }
  return out;
}

// 1. Markets
test('Market registry supports XAU/USD primary and extensible instruments with distinct pip sizes', () => {
  const xau = markets.getInstrument('XAUUSD');
  const eur = markets.getInstrument('EUR/USD');
  const jpy = markets.getInstrument('USD/JPY');
  assert.strictEqual(xau.symbol, 'XAU/USD');
  assert.notStrictEqual(xau.pipSize, eur.pipSize);
  assert.notStrictEqual(eur.pipSize, jpy.pipSize);
  assert.strictEqual(xau.enabledByDefault, true);
});

// 2. Analysis engine — missing/insufficient/stale data MUST return WAIT
test('Missing candles return WAIT with null strength', () => {
  const res = analysis.analyzeTimeframe([], { timeframe: '15m' });
  assert.strictEqual(res.signal, 'WAIT');
  assert.strictEqual(res.strength, null);
  assert.strictEqual(res.dataStatus, 'MISSING');
});

test('Insufficient candles (<60) return WAIT', () => {
  const small = makeDeterministicTrendCandles(35, 2500, 1.2);
  const res = analysis.analyzeTimeframe(small, { timeframe: '15m' });
  assert.strictEqual(res.signal, 'WAIT');
  assert.strictEqual(res.strength, null);
  assert.strictEqual(res.dataStatus, 'INSUFFICIENT');
});

test('Stale candles return WAIT even when candle count is sufficient', () => {
  const data = makeDeterministicTrendCandles(90, 2500, 1.2);
  const res = analysis.analyzeTimeframe(data, { timeframe: '15m', isStale: true });
  assert.strictEqual(res.signal, 'WAIT');
  assert.strictEqual(res.strength, null);
  assert.strictEqual(res.dataStatus, 'STALE');
});

test('All indicators (EMA20, EMA50, RSI14, MACD, ATR14, ADX14, BB) compute valid numbers on 90 candles', () => {
  const data = makeDeterministicTrendCandles(90, 2600, 1.1);
  const res = analysis.analyzeTimeframe(data, { timeframe: '1h' });
  assert.strictEqual(res.dataStatus, 'OK');
  assert.ok(Number.isFinite(res.indicators.ema20));
  assert.ok(Number.isFinite(res.indicators.ema50));
  assert.ok(Number.isFinite(res.indicators.rsi14));
  assert.ok(Number.isFinite(res.indicators.macd));
  assert.ok(Number.isFinite(res.indicators.atr14));
  assert.ok(Number.isFinite(res.indicators.adx14));
  assert.ok(Number.isFinite(res.indicators.bbUpper));
  assert.ok(Number.isFinite(res.indicators.bbLower));
});

test('Multi-timeframe analysis returns WAIT when all timeframes are empty', () => {
  const mtf = analysis.analyzeMultiTimeframe({ '5m': [], '15m': [], '1h': [], '4h': [] });
  assert.strictEqual(mtf.signal, 'WAIT');
  assert.strictEqual(mtf.availableTimeframes, 0);
});

// 3. Risk Manager
test('Risk manager blocks trade when data is missing or stale', () => {
  const xau = markets.getInstrument('XAU/USD');
  const r = risk.calculatePosition({
    instrument: xau,
    dataAvailable: false,
    dataStale: true,
    accountBalance: 10000,
    riskPercent: 1,
    entryPrice: 2650,
    stopLoss: 2640
  });
  assert.strictEqual(r.allowed, false);
});

test('Risk manager computes instrument-specific specs & never assumes leverage', () => {
  const xau = markets.getInstrument('XAU/USD');
  const eur = markets.getInstrument('EUR/USD');
  const spx = markets.getInstrument('SPX');
  const rx = risk.calculatePosition({
    instrument: xau,
    dataAvailable: true,
    dataStale: false,
    accountBalance: 10000,
    riskPercent: 1,
    entryPrice: 2650,
    stopLoss: 2640,
    takeProfit: 2670
  });
  const re = risk.calculatePosition({
    instrument: eur,
    dataAvailable: true,
    dataStale: false,
    accountBalance: 10000,
    riskPercent: 1,
    entryPrice: 1.0800,
    stopLoss: 1.0780,
    takeProfit: 1.0840
  });
  const rs = risk.calculatePosition({
    instrument: spx,
    dataAvailable: true,
    dataStale: false,
    accountBalance: 10000,
    riskPercent: 1,
    entryPrice: 6000,
    stopLoss: 5980,
    takeProfit: 6040
  });
  assert.strictEqual(rx.allowed, true);
  assert.strictEqual(rx.riskReward, 2);
  assert.strictEqual(rx.estimatedMargin, null);
  assert.strictEqual(rx.brokerLeverageProvided, false);
  assert.notStrictEqual(rx.pipSize, re.pipSize);
  assert.notStrictEqual(rx.contractSize, re.contractSize);
  assert.notStrictEqual(rx.recommendedLots, re.recommendedLots);
  assert.notStrictEqual(rx.pipValuePerLot, rs.pipValuePerLot);
});

test('Risk manager enforces daily loss limit', () => {
  const xau = markets.getInstrument('XAU/USD');
  const r = risk.calculatePosition({
    instrument: xau,
    dataAvailable: true,
    dataStale: false,
    accountBalance: 10000,
    riskPercent: 1,
    entryPrice: 2650,
    stopLoss: 2640,
    dailyLossLimitPercent: 3,
    dailyRealizedPnL: -350
  });
  assert.strictEqual(r.allowed, false);
  assert.strictEqual(r.dailyLossBreached, true);
});

// 4. Paper Trading & Live Order Safety
test('Paper trading allows simulated trade with valid data and blocks live orders', () => {
  const acct = paper.createPaperAccount({ initialBalance: 10000, dailyLossLimitPercent: 3 });
  assert.strictEqual(acct.isLiveTradingAllowed(), false);
  const liveAttempt = acct.sendLiveOrder({ symbol: 'XAU/USD', side: 'BUY', lots: 1 });
  assert.strictEqual(liveAttempt.ok, false);
  assert.strictEqual(liveAttempt.blocked, true);

  const realFlagAttempt = acct.openPaperTrade({ isLive: true, dataAvailable: true, symbol: 'XAU/USD', side: 'BUY', entryPrice: 2650, lots: 0.1, contractSize: 100 });
  assert.strictEqual(realFlagAttempt.ok, false);
  assert.strictEqual(realFlagAttempt.blocked, true);

  const opened = acct.openPaperTrade({ dataAvailable: true, dataStale: false, symbol: 'XAU/USD', side: 'BUY', entryPrice: 2650, lots: 0.1, contractSize: 100 });
  assert.strictEqual(opened.ok, true);
  const closed = acct.closePaperTrade(opened.position.id, 2660, { dataAvailable: true });
  assert.strictEqual(closed.ok, true);
  assert.strictEqual(closed.balance, 10100);
});

// 5. Data Provider Error Handling
test('Data provider handles HTTP 429 rate limit and invalid payloads cleanly', () => {
  const rl = provider.parseTwelveDataPrice({ status: 'error', code: 429, message: 'limit' });
  assert.strictEqual(rl.ok, false);
  assert.strictEqual(rl.error, 'RATE_LIMITED');
  const bad = provider.parseTwelveDataTimeSeries({});
  assert.strictEqual(bad.ok, false);
});

test('Data provider rejects missing backend URL without fake prices', async () => {
  const c = provider.createClient({ backendBaseUrl: '' });
  const res = await c.fetchPrice('XAU/USD');
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error, 'NO_BACKEND');
});

// 6. News Separation
test('News classifier separates confirmed headline from analytical interpretation', () => {
  const item = news.classifyItem({
    source: 'Federal Reserve',
    url: 'https://www.federalreserve.gov/newsevents/pressreleases.htm',
    publishedAt: '2026-12-01T19:00:00Z',
    title: 'FOMC releases interest rate decision'
  });
  assert.strictEqual(item.impact, 'HIGH');
  assert.ok(item.confirmedHeadline.includes('FOMC'));
  assert.ok(item.analyticalNote.length > 0);
});


test('Dual-mode LIVE arming requires explicit checks & LIVE phrase, and requires SL', () => {
  const acct = paper.createPaperAccount({ initialBalance: 10000, dailyLossLimitPercent: 3 });
  assert.strictEqual(acct.isLiveTradingAllowed(), false);
  const bad1 = acct.armLiveMode({ riskAcknowledged: true, safetyChecklistPassed: true, mt5BridgeVerified: true, confirmationPhrase: 'YES' });
  assert.strictEqual(bad1.ok, false);
  const bad2 = acct.armLiveMode({ riskAcknowledged: true, safetyChecklistPassed: false, mt5BridgeVerified: true, confirmationPhrase: 'LIVE' });
  assert.strictEqual(bad2.ok, false);
  const okArm = acct.armLiveMode({ riskAcknowledged: true, safetyChecklistPassed: true, mt5BridgeVerified: true, confirmationPhrase: 'LIVE' });
  assert.strictEqual(okArm.ok, true);
  assert.strictEqual(acct.isLiveTradingAllowed(), true);
  const noSl = acct.prepareLiveOrder({ dataAvailable: true, dataStale: false, symbol: 'XAU/USD', side: 'BUY', lots: 0.01 });
  assert.strictEqual(noSl.ok, false);
  assert.strictEqual(noSl.error, 'STOP_LOSS_REQUIRED');
  const okOrder = acct.prepareLiveOrder({ dataAvailable: true, dataStale: false, symbol: 'XAU/USD', side: 'BUY', lots: 0.01, stopLoss: 2600 });
  assert.strictEqual(okOrder.ok, true);
  assert.strictEqual(okOrder.payload.account_mode, 'LIVE');
  const backDemo = acct.switchToPaperMode();
  assert.strictEqual(backDemo.ok, true);
  assert.strictEqual(acct.isLiveTradingAllowed(), false);
});

console.log(`\nALL_JS_TESTS_PASSED=${passed}`);
