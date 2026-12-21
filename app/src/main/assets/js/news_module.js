(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HokshaNews = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Authoritative Economic & Macro News Catalog.
   * Strictly separates confirmed source headlines from analytical interpretations.
   * Never fabricates live events or fake timestamps.
   */
  const TRACKED_SOURCES = Object.freeze([
    {
      id: 'fed',
      category: 'Federal Reserve / أسعار الفائدة',
      name: 'Board of Governors of the Federal Reserve System',
      url: 'https://www.federalreserve.gov/newsevents/pressreleases.htm',
      feedUrl: 'https://www.federalreserve.gov/feeds/press_all.xml',
      impact: 'HIGH'
    },
    {
      id: 'bls',
      category: 'BLS / CPI / PPI / NFP',
      name: 'U.S. Bureau of Labor Statistics',
      url: 'https://www.bls.gov/news.release/',
      feedUrl: 'https://www.bls.gov/feed/bls_latest.rss',
      impact: 'HIGH'
    },
    {
      id: 'bea',
      category: 'BEA / الناتج المحلي وPCE',
      name: 'U.S. Bureau of Economic Analysis',
      url: 'https://www.bea.gov/news',
      feedUrl: 'https://apps.bea.gov/rss/rss.xml',
      impact: 'HIGH'
    },
    {
      id: 'treasury',
      category: 'الدولار الأمريكي والعوائد',
      name: 'U.S. Department of the Treasury — Yield Curve',
      url: 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates',
      feedUrl: null,
      impact: 'MEDIUM'
    },
    {
      id: 'geopolitical',
      category: 'الأخبار الجيوسياسية',
      name: 'مراقبة المصادر الرسمية والوكالات الدولية',
      url: null,
      feedUrl: null,
      impact: 'HIGH'
    }
  ]);

  const KEYWORDS = Object.freeze([
    { key: 'CPI', labelAr: 'التضخم (CPI)', impact: 'HIGH' },
    { key: 'PPI', labelAr: 'أسعار المنتجين (PPI)', impact: 'HIGH' },
    { key: 'NFP', labelAr: 'الوظائف غير الزراعية (NFP)', impact: 'HIGH' },
    { key: 'PAYROLL', labelAr: 'تقرير الوظائف', impact: 'HIGH' },
    { key: 'FOMC', labelAr: 'الاحتياطي الفيدرالي (FOMC)', impact: 'HIGH' },
    { key: 'INTEREST RATE', labelAr: 'أسعار الفائدة', impact: 'HIGH' },
    { key: 'TREASURY', labelAr: 'عوائد السندات الأمريكية', impact: 'MEDIUM' },
    { key: 'YIELD', labelAr: 'العوائد', impact: 'MEDIUM' },
    { key: 'DOLLAR', labelAr: 'الدولار الأمريكي', impact: 'MEDIUM' },
    { key: 'GDP', labelAr: 'الناتج المحلي (GDP)', impact: 'MEDIUM' },
    { key: 'PCE', labelAr: 'التضخم الأساسي (PCE)', impact: 'HIGH' },
    { key: 'GEOPOLITIC', labelAr: 'تطورات جيوسياسية', impact: 'HIGH' }
  ]);

  function classifyItem(rawItem) {
    const title = String((rawItem && rawItem.title) || '').trim();
    const upper = title.toUpperCase();
    const tags = [];
    let impact = 'LOW';

    for (const kw of KEYWORDS) {
      if (upper.includes(kw.key)) {
        tags.push(kw.labelAr);
        if (kw.impact === 'HIGH') impact = 'HIGH';
        else if (kw.impact === 'MEDIUM' && impact === 'LOW') impact = 'MEDIUM';
      }
    }

    return {
      source: rawItem.source || 'مصدر غير محدد',
      url: rawItem.url || null,
      publishedAt: rawItem.publishedAt || null,
      confirmedHeadline: title,
      impact,
      tags,
      // Explicitly separated analytical interpretation — never mixed with confirmed headline
      analyticalNote: rawItem.analyticalNote || 'لا يوجد تفسير تحليلي مرفق — اعتمد على النص الرسمي للمصدر.'
    };
  }

  return {
    TRACKED_SOURCES,
    classifyItem
  };
});
