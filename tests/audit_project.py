#!/usr/bin/env python3
"""Structural and security-hygiene checks for HOKSHA 1.8.2."""
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REQUIRED = [
    "settings.gradle.kts", "build.gradle.kts", "gradle.properties",
    "gradle/wrapper/gradle-wrapper.properties", "app/build.gradle.kts",
    "app/src/main/AndroidManifest.xml", "app/src/main/java/com/hoksha/aitrader/MainActivity.kt",
    "app/src/main/java/com/hoksha/aitrader/BridgeRequestFactory.kt",
    "app/src/main/assets/index.html", "app/src/main/assets/css/hoksha.css",
    "app/src/main/assets/js/market_registry.js", "app/src/main/assets/js/analysis_engine.js",
    "app/src/main/assets/js/risk_manager.js", "app/src/main/assets/js/paper_trading.js",
    "app/src/main/assets/js/data_provider.js", "app/src/main/assets/js/news_module.js",
    "app/src/main/assets/js/chart_renderer.js", "app/src/main/assets/js/app.js",
    "backend_proxy/server.py", "backend_proxy/vercel_app.py",
    "mt5_connector/hoksha_mt5_demo_bridge.py", "tests/run_js_tests.js", "tests/run_py_tests.py",
]
SECRET_PATTERNS = [re.compile(r"sk-[A-Za-z0-9]{20,}"), re.compile(r"apikey=[A-Za-z0-9]{16,}", re.I)]


def main() -> int:
    errors = []
    for rel in REQUIRED:
        if not (ROOT / rel).is_file():
            errors.append(f"MISSING_FILE: {rel}")

    html_path = ROOT / "app/src/main/assets/index.html"
    if html_path.exists():
        html = html_path.read_text(encoding="utf-8")
        if "<!DOCTYPE html>" not in html[:100].upper():
            errors.append("INVALID_HTML: missing doctype at document start")
        for src in re.findall(r'<script[^>]+src=["\']([^"\']+)["\']', html, flags=re.I):
            if not (html_path.parent / src).is_file():
                errors.append(f"MISSING_SCRIPT: {src}")
        for required in ("market_registry.js", "analysis_engine.js", "risk_manager.js", "paper_trading.js", "data_provider.js", "news_module.js", "chart_renderer.js", "app.js"):
            if required not in html:
                errors.append(f"HTML_SCRIPT_NOT_REFERENCED: {required}")

    scan_extensions = {".js", ".html", ".css", ".kt", ".kts", ".py", ".xml", ".json", ".toml"}
    for path in ROOT.rglob("*"):
        if not path.is_file() or path.suffix not in scan_extensions or "tests" in path.parts:
            continue
        try:
            source = path.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        rel = path.relative_to(ROOT).as_posix()
        for pattern in SECRET_PATTERNS:
            if pattern.search(source):
                errors.append(f"POSSIBLE_HARDCODED_SECRET: {rel}")
        if path.suffix == ".kt" and source.count("{") != source.count("}"):
            errors.append(f"UNBALANCED_KOTLIN_BRACES: {rel}")

    if errors:
        for error in errors:
            print("FAIL:", error)
        return 1
    print(f"PASS: {len(REQUIRED)} required files; HTML script paths resolve; no hard-coded provider secrets; Kotlin braces balanced")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
