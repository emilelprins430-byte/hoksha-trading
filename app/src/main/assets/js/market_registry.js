(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HokshaMarkets = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Extensible Market Registry.
   * Each instrument carries its own explicit pipSize, tickSize, contractSize,
   * and quoteCurrency. No global/fixed pip value is ever assumed.
   * Leverage and margin are intentionally null unless supplied by the user's broker.
   */
  const INSTRUMENTS = Object.freeze({
    'XAU/USD': Object.freeze({
      id: 'XAU/USD',
      symbol: 'XAU/USD',
      twelveDataSymbol: 'XAU/USD',
      displayName: 'الذهب / الدولار الأمريكي',
      shortName: 'XAUUSD',
      assetClass: 'commodity',
      enabledByDefault: true,
      priceDecimals: 2,
      pipSize: 0.1,
      tickSize: 0.01,
      contractSize: 100, // Standard 1 lot = 100 troy oz (broker-specific override supported)
      quoteCurrency: 'USD',
      baseCurrency: 'XAU',
      defaultTimeframes: ['5m', '15m', '1h', '4h'],
      staleAfterMs: 120000
    }),
    'EUR/USD': Object.freeze({
      id: 'EUR/USD',
      symbol: 'EUR/USD',
      twelveDataSymbol: 'EUR/USD',
      displayName: 'اليورو / الدولار الأمريكي',
      shortName: 'EURUSD',
      assetClass: 'forex',
      enabledByDefault: false,
      priceDecimals: 5,
      pipSize: 0.0001,
      tickSize: 0.00001,
      contractSize: 100000,
      quoteCurrency: 'USD',
      baseCurrency: 'EUR',
      defaultTimeframes: ['5m', '15m', '1h', '4h'],
      staleAfterMs: 120000
    }),
    'GBP/USD': Object.freeze({
      id: 'GBP/USD',
      symbol: 'GBP/USD',
      twelveDataSymbol: 'GBP/USD',
      displayName: 'الجنيه الإسترليني / الدولار',
      shortName: 'GBPUSD',
      assetClass: 'forex',
      enabledByDefault: false,
      priceDecimals: 5,
      pipSize: 0.0001,
      tickSize: 0.00001,
      contractSize: 100000,
      quoteCurrency: 'USD',
      baseCurrency: 'GBP',
      defaultTimeframes: ['5m', '15m', '1h', '4h'],
      staleAfterMs: 120000
    }),
    'USD/JPY': Object.freeze({
      id: 'USD/JPY',
      symbol: 'USD/JPY',
      twelveDataSymbol: 'USD/JPY',
      displayName: 'الدولار / الين الياباني',
      shortName: 'USDJPY',
      assetClass: 'forex',
      enabledByDefault: false,
      priceDecimals: 3,
      pipSize: 0.01,
      tickSize: 0.001,
      contractSize: 100000,
      quoteCurrency: 'JPY',
      baseCurrency: 'USD',
      defaultTimeframes: ['5m', '15m', '1h', '4h'],
      staleAfterMs: 120000
    }),
    'SPX': Object.freeze({
      id: 'SPX',
      symbol: 'SPX',
      twelveDataSymbol: 'SPX',
      displayName: 'مؤشر S&P 500',
      shortName: 'SPX',
      assetClass: 'index',
      enabledByDefault: false,
      priceDecimals: 2,
      pipSize: 1.0,
      tickSize: 0.01,
      contractSize: 1,
      quoteCurrency: 'USD',
      baseCurrency: 'SPX',
      defaultTimeframes: ['5m', '15m', '1h', '4h'],
      staleAfterMs: 180000
    }),
    'AAPL': Object.freeze({
      id: 'AAPL',
      symbol: 'AAPL',
      twelveDataSymbol: 'AAPL',
      displayName: 'سهم Apple Inc.',
      shortName: 'AAPL',
      assetClass: 'equity',
      enabledByDefault: false,
      priceDecimals: 2,
      pipSize: 0.01,
      tickSize: 0.01,
      contractSize: 1,
      quoteCurrency: 'USD',
      baseCurrency: 'AAPL',
      defaultTimeframes: ['5m', '15m', '1h', '4h'],
      staleAfterMs: 180000
    })
  });

  const TIMEFRAME_MAP = Object.freeze({
    '5m': { label: '5 دقائق', twelveDataInterval: '5min', minutes: 5 },
    '15m': { label: '15 دقيقة', twelveDataInterval: '15min', minutes: 15 },
    '1h': { label: 'ساعة واحدة', twelveDataInterval: '1h', minutes: 60 },
    '4h': { label: '4 ساعات', twelveDataInterval: '4h', minutes: 240 }
  });

  function getInstrument(symbol) {
    if (!symbol) return INSTRUMENTS['XAU/USD'];
    const key = String(symbol).toUpperCase().replace(/\s+/g, '');
    if (INSTRUMENTS[key]) return INSTRUMENTS[key];
    // Support compact format like XAUUSD
    const match = Object.values(INSTRUMENTS).find(
      (i) => i.shortName.toUpperCase() === key || i.twelveDataSymbol.toUpperCase() === key
    );
    return match || null;
  }

  function listInstruments(options) {
    const opts = options || {};
    const all = Object.values(INSTRUMENTS);
    if (opts.assetClass) return all.filter((i) => i.assetClass === opts.assetClass);
    return all;
  }

  function getDefaultSymbol() {
    return 'XAU/USD';
  }

  function getTimeframe(tf) {
    return TIMEFRAME_MAP[tf] || null;
  }

  function getSupportedTimeframes() {
    return Object.keys(TIMEFRAME_MAP);
  }

  return {
    INSTRUMENTS,
    TIMEFRAME_MAP,
    getInstrument,
    listInstruments,
    getDefaultSymbol,
    getTimeframe,
    getSupportedTimeframes
  };
});
