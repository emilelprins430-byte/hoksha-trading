(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HokshaChart = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Pure Canvas Candlestick Chart Renderer with EMA20/EMA50 overlays.
   * NEVER draws fake/random candles — shows a clean empty state when no real candles exist.
   */
  function renderCandles(canvas, candles, overlays) {
    if (!canvas || !canvas.getContext) return false;
    const ctx = canvas.getContext('2d');
    const w = canvas.clientWidth || 640;
    const h = canvas.clientHeight || 260;
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    canvas.width = Math.max(1, Math.floor(w * dpr));
    canvas.height = Math.max(1, Math.floor(h * dpr));
    ctx.scale(dpr, dpr);

    // Background
    ctx.fillStyle = '#0f1520';
    ctx.fillRect(0, 0, w, h);

    if (!Array.isArray(candles) || candles.length === 0) {
      ctx.fillStyle = '#8b9bb4';
      ctx.font = '600 13px "Segoe UI", Tahoma, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('بانتظار شموع حقيقية من Twelve Data لعرض الرسم البياني', w / 2, h / 2);
      return false;
    }

    const view = candles.slice(-80);
    const padL = 14;
    const padR = 62;
    const padT = 18;
    const padB = 22;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    let minP = Infinity;
    let maxP = -Infinity;
    for (const c of view) {
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
    }
    if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) {
      maxP = minP + 1;
    }
    const range = maxP - minP;
    minP -= range * 0.06;
    maxP += range * 0.06;
    const yOf = (p) => padT + ((maxP - p) / (maxP - minP)) * plotH;

    // Grid
    ctx.strokeStyle = 'rgba(139, 155, 180, 0.14)';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#8b9bb4';
    ctx.font = '11px monospace';
    ctx.textAlign = 'left';
    for (let i = 0; i <= 4; i++) {
      const p = minP + ((maxP - minP) * i) / 4;
      const y = yOf(p);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      ctx.fillText(p.toFixed(2), w - padR + 6, y + 4);
    }

    // Candles
    const step = plotW / view.length;
    const bodyW = Math.max(2, Math.min(12, step * 0.65));
    for (let i = 0; i < view.length; i++) {
      const c = view[i];
      const cx = padL + i * step + step / 2;
      const up = c.close >= c.open;
      const color = up ? '#0ecb81' : '#f6465d';
      ctx.strokeStyle = color;
      ctx.fillStyle = color;

      ctx.beginPath();
      ctx.moveTo(cx, yOf(c.high));
      ctx.lineTo(cx, yOf(c.low));
      ctx.stroke();

      const yOpen = yOf(c.open);
      const yClose = yOf(c.close);
      const top = Math.min(yOpen, yClose);
      const bh = Math.max(1.5, Math.abs(yClose - yOpen));
      ctx.fillRect(cx - bodyW / 2, top, bodyW, bh);
    }

    // Optional EMA overlays
    const ov = overlays || {};
    function drawLine(arr, color) {
      if (!Array.isArray(arr)) return;
      const tail = arr.slice(-view.length);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < tail.length; i++) {
        const val = tail[i];
        if (typeof val !== 'number' || !Number.isFinite(val)) continue;
        const cx = padL + i * step + step / 2;
        const cy = yOf(val);
        if (!started) { ctx.moveTo(cx, cy); started = true; }
        else ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }
    drawLine(ov.ema20, '#f0b90b');
    drawLine(ov.ema50, '#3b82f6');

    return true;
  }

  return { renderCandles };
});
