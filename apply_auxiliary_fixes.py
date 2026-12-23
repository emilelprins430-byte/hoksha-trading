#!/usr/bin/env python3
"""Apply the two small source edits that cannot be represented as full-file replacements."""
from pathlib import Path


def replace_all(path: Path, old: str, new: str, label: str) -> int:
    if not path.is_file():
        raise SystemExit(f"Missing required source file: {path}")
    source = path.read_text(encoding="utf-8")
    if old not in source:
        if new in source:
            print(f"Already applied: {label}")
            return 0
        raise SystemExit(f"Expected source expression not found for: {label}; inspect the file manually.")
    count = source.count(old)
    path.write_text(source.replace(old, new), encoding="utf-8")
    print(f"Applied: {label} ({count} replacement(s))")
    return count


def main() -> int:
    root = Path(__file__).resolve().parent
    analysis = root / "app/src/main/assets/js/analysis_engine.js"
    paper = root / "app/src/main/assets/js/paper_trading.js"

    replace_all(
        analysis,
        "avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss)",
        "avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss)",
        "flat-market RSI returns 50 instead of 100",
    )

    # Remember the latest real quote map passed to getStatus so new PAPER entries
    # also respect the daily loss guard when the open book is already underwater.
    replace_all(
        paper,
        "    let state = {\n",
        "    let lastKnownPrices = {};\n\n    let state = {\n",
        "PAPER account keeps latest known market prices",
    )
    replace_all(
        paper,
        "      const prices = currentPriceMap || {};\n",
        "      const prices = currentPriceMap || {};\n      lastKnownPrices = Object.assign({}, lastKnownPrices, prices);\n",
        "PAPER account updates mark-to-market prices",
    )
    replace_all(
        paper,
        "        dailyLossBreached: state.dailyRealizedPnL <= -dailyLimitAmount,\n",
        "        dailyLossBreached: state.dailyRealizedPnL + unrealizedPnL <= -dailyLimitAmount,\n",
        "PAPER status includes unrealized loss in daily drawdown",
    )
    replace_all(
        paper,
        "      if (state.dailyRealizedPnL <= -dailyLimitAmount) {\n",
        "      const openFloatingPnL = state.openPositions.reduce((total, pos) => {\n        const px = lastKnownPrices[pos.symbol];\n        if (typeof px !== 'number' || !Number.isFinite(px)) return total;\n        const direction = pos.side === 'BUY' ? 1 : -1;\n        return total + (px - pos.entryPrice) * direction * pos.lots * pos.contractSize;\n      }, 0);\n      if (state.dailyRealizedPnL + openFloatingPnL <= -dailyLimitAmount) {\n",
        "PAPER blocks new entries when realized plus floating daily loss breaches limit",
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
