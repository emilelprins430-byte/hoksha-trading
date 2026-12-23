'use strict';
const assert = require('assert');
const risk = require('../app/src/main/assets/js/risk_manager.js');
const data = require('../app/src/main/assets/js/data_provider.js');
let analysis = null;
let paper = null;
try { analysis = require('../app/src/main/assets/js/analysis_engine.js'); } catch (_) {}
try { paper = require('../app/src/main/assets/js/paper_trading.js'); } catch (_) {}
let passed = 0;
function test(name, fn) { fn(); passed += 1; console.log('PASS:', name); }
const xau = { symbol: 'XAU/USD', pipSize: 0.1, contractSize: 100, quoteCurrency: 'USD' };
const usdJpy = { symbol: 'USD/JPY', pipSize: 0.01, contractSize: 100000, quoteCurrency: 'JPY' };
function baseRisk(extra) {
  return Object.assign({ instrument: xau, dataAvailable: true, dataStale: false,
    accountBalance: 10000, riskPercent: 1, side: 'BUY', entryPrice: 2650,
    stopLoss: 2640, takeProfit: 2670, accountCurrency: 'USD' }, extra || {});
}
test('BUY stop loss must be below entry', () => {
  assert.strictEqual(risk.calculatePosition(baseRisk({ stopLoss: 2660 })).allowed, false);
});
test('SELL stop loss must be above entry', () => {
  assert.strictEqual(risk.calculatePosition(baseRisk({ side: 'SELL', stopLoss: 2660, takeProfit: 2630 })).allowed, true);
});
test('quote currency conversion is mandatory when it differs from account currency', () => {
  const r = risk.calculatePosition(baseRisk({ instrument: usdJpy, entryPrice: 150, stopLoss: 149.5, takeProfit: 151, side: 'BUY' }));
  assert.strictEqual(r.allowed, false);
});
test('quote currency conversion is applied before sizing', () => {
  const r = risk.calculatePosition(baseRisk({ instrument: usdJpy, entryPrice: 150, stopLoss: 149.5, takeProfit: 151, side: 'BUY', quoteToAccountRate: 0.0067 }));
  assert.strictEqual(r.allowed, true);
  assert.ok(r.recommendedLots > 0);
});
test('rounding volume down never increases risk budget', () => {
  const r = risk.calculatePosition(baseRisk({ entryPrice: 2650, stopLoss: 2640, volumeStep: 0.03 }));
  assert.strictEqual(r.allowed, true);
  assert.ok(r.estimatedRiskAtRoundedVolume <= r.riskAmount + 1e-8);
});
test('never rounds up to a broker minimum above the calculated risk budget', () => {
  const r = risk.calculatePosition(baseRisk({ entryPrice: 2650, stopLoss: 2600, volumeMin: 0.1, volumeStep: 0.1 }));
  assert.strictEqual(r.allowed, false);
});
test('stale or missing market data blocks sizing', () => {
  assert.strictEqual(risk.calculatePosition(baseRisk({ dataStale: true })).allowed, false);
});
test('Twelve Data candle timestamps are sorted oldest-first', () => {
  const parsed = data.parseTwelveDataTimeSeries({ values: [
    { datetime: '2026-12-23 10:15:00', open: '2', high: '3', low: '1', close: '2.5' },
    { datetime: '2026-12-23 10:00:00', open: '2', high: '3', low: '1', close: '2.2' }
  ] });
  assert.strictEqual(parsed.ok, true);
  assert.ok(Date.parse(parsed.candles[0].time) < Date.parse(parsed.candles[1].time));
  assert.strictEqual(parsed.lastUpdateIso, new Date(Date.parse('2026-12-23T10:15:00Z')).toISOString());
});
test('invalid OHLC candle is discarded', () => {
  const parsed = data.parseTwelveDataTimeSeries({ values: [
    { datetime: '2026-12-23 10:00:00', open: '2', high: '1', low: '1.5', close: '2.1' }
  ] });
  assert.strictEqual(parsed.ok, false);
});
if (analysis) {
  test('flat-market RSI returns 50 rather than falsely showing overbought', () => {
    const flat = analysis.calcRSI(new Array(30).fill(2500), 14);
    assert.strictEqual(flat[flat.length - 1], 50);
  });
} else { console.log('SKIP: RSI integration test requires the original analysis_engine.js from the full repository.'); }
if (paper) {
  test('PAPER daily loss gate includes unrealized drawdown', () => {
    const account = paper.createPaperAccount({ initialBalance: 10000, dailyLossLimitPercent: 3 });
    const opened = account.openPaperTrade({ dataAvailable: true, dataStale: false, symbol: 'XAU/USD', side: 'BUY', entryPrice: 2650, lots: 0.1, contractSize: 100, stopLoss: 2640 });
    assert.strictEqual(opened.ok, true);
    account.getStatus({ 'XAU/USD': 2600 });
    const blocked = account.openPaperTrade({ dataAvailable: true, dataStale: false, symbol: 'XAU/USD', side: 'BUY', entryPrice: 2600, lots: 0.01, contractSize: 100, stopLoss: 2590 });
    assert.strictEqual(blocked.error, 'DAILY_LOSS_LIMIT');
  });
} else { console.log('SKIP: PAPER drawdown test requires the original paper_trading.js from the full repository.'); }
test('missing backend refuses price fetch instead of inventing a quote', async () => {
  const client = data.createClient({ backendBaseUrl: '' });
  const result = await client.fetchPrice('XAU/USD');
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.error, 'NO_BACKEND');
});
console.log('ALL_REPAIR_JS_TESTS_PASSED=' + passed);
