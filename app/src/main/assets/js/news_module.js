(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HokshaNews = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TRACKED_SOURCES = Object.freeze([
    { id: 'fed', category: 'Federal Reserve / الفائدة', name: 'Federal Reserve', url: 'https://www.federalreserve.gov/newsevents/pressreleases.htm', feedUrl: 'https://www.federalreserve.gov/feeds/press_all.xml', impact: 'HIGH' },
    { id: 'bls', category: 'CPI / PPI / NFP', name: 'U.S. Bureau of Labor Statistics', url: 'https://www.bls.gov/news.release/', feedUrl: 'https://www.bls.gov/feed/bls_latest.rss', impact: 'HIGH' },
    { id: 'bea', category: 'GDP / PCE', name: 'U.S. Bureau of Economic Analysis', url: 'https://www.bea.gov/news', feedUrl: 'https://apps.bea.gov/rss/rss.xml', impact: 'HIGH' },
    { id: 'treasury', category: 'عوائد السندات', name: 'U.S. Treasury', url: 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates', feedUrl: null, impact: 'MEDIUM' },
    { id: 'un', category: 'الأخبار الجيوسياسية', name: 'United Nations News', url: 'https://news.un.org/', feedUrl: 'https://news.un.org/feed/subscribe/en/news/all/rss.xml', impact: 'HIGH' }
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
    { key: 'GEOPOLITIC', labelAr: 'تطورات جيوسياسية', impact: 'HIGH' },
    { key: 'IRAN', labelAr: 'إيران', impact: 'HIGH' },
    { key: 'MIDDLE EAST', labelAr: 'الشرق الأوسط', impact: 'HIGH' },
    { key: 'OIL', labelAr: 'النفط والطاقة', impact: 'HIGH' },
    { key: 'CRUDE', labelAr: 'النفط الخام', impact: 'HIGH' },
    { key: 'SANCTION', labelAr: 'العقوبات', impact: 'HIGH' },
    { key: 'CEASEFIRE', labelAr: 'وقف إطلاق النار', impact: 'HIGH' },
    { key: 'MILITARY', labelAr: 'تطورات عسكرية', impact: 'HIGH' },
    { key: 'WAR', labelAr: 'نزاع مسلح', impact: 'HIGH' }
  ]);

  function classifyItem(rawItem) {
    const raw = rawItem || {};
    const title = String(raw.title || raw.confirmedHeadline || '').trim();
    const upper = title.toUpperCase();
    const tags = [];
    let impact = String(raw.source || '').toUpperCase().includes('UNITED NATIONS') ? 'HIGH' : 'LOW';
    for (const keyword of KEYWORDS) {
      if (upper.includes(keyword.key)) {
        tags.push(keyword.labelAr);
        if (keyword.impact === 'HIGH') impact = 'HIGH';
        else if (keyword.impact === 'MEDIUM' && impact === 'LOW') impact = 'MEDIUM';
      }
    }
    return {
      source: raw.source || 'مصدر غير محدد', url: raw.url || null,
      publishedAt: raw.publishedAt || null, confirmedHeadline: title,
      impact: impact, tags: tags,
      analyticalNote: 'التصنيف آلي بالكلمات المفتاحية ولا يحدد اتجاه أثر الخبر على الذهب. راجع النص الأصلي والسياق قبل اتخاذ قرار.'
    };
  }
  return { TRACKED_SOURCES: TRACKED_SOURCES, classifyItem: classifyItem };
});
