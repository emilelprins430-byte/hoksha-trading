#!/usr/bin/env python3
"""Static audit for project structure, Kotlin/Gradle files, and security hygiene."""
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))

REQUIRED_FILES = [
    "settings.gradle.kts",
    "build.gradle.kts",
    "gradle.properties",
    "gradle/wrapper/gradle-wrapper.properties",
    "app/build.gradle.kts",
    "app/src/main/AndroidManifest.xml",
    "app/src/main/java/com/hoksha/aitrader/MainActivity.kt",
    "app/src/main/java/com/hoksha/aitrader/BridgeRequestFactory.kt",
    "app/src/main/assets/index.html",
    "app/src/main/assets/css/hoksha.css",
    "app/src/main/assets/js/market_registry.js",
    "app/src/main/assets/js/analysis_engine.js",
    "app/src/main/assets/js/risk_manager.js",
    "app/src/main/assets/js/paper_trading.js",
    "app/src/main/assets/js/data_provider.js",
    "app/src/main/assets/js/news_module.js",
    "app/src/main/assets/js/app.js",
    "backend_proxy/server.py",
    "mt5_connector/hoksha_mt5_demo_bridge.py",
]

SECRET_PATTERNS = [
    re.compile(r"sk-[A-Za-z0-9]{20,}"),
    re.compile(r"apikey=[A-Za-z0-9]{16,}", re.I),
]


def main() -> int:
    errors = []

    for rel in REQUIRED_FILES:
        full = os.path.join(ROOT, rel)
        if not os.path.isfile(full):
            errors.append(f"MISSING_FILE: {rel}")
    print(f"Checked {len(REQUIRED_FILES)} required files")

    # Scan assets/src for forbidden patterns
    for dirpath, _, filenames in os.walk(ROOT):
        if os.path.basename(dirpath) == "tests":
            continue
        for fn in filenames:
            if not fn.endswith((".js", ".html", ".css", ".kt", ".kts", ".py", ".xml")):
                continue
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, ROOT)
            with open(full, "r", encoding="utf-8", errors="ignore") as f:
                txt = f.read()
            if fn.endswith(".js") and "Math.random" in txt:
                errors.append(f"FORBIDDEN_RANDOM: {rel}")
            if fn.endswith(".js") and "localStorage" in txt:
                errors.append(f"FORBIDDEN_LOCALSTORAGE: {rel}")
            for pat in SECRET_PATTERNS:
                if pat.search(txt):
                    errors.append(f"POSSIBLE_SECRET: {rel}")
            if fn.endswith(".kt"):
                if txt.count("{") != txt.count("}"):
                    errors.append(f"UNBALANCED_BRACES_KT: {rel}")

    if errors:
        for e in errors:
            print("FAIL:", e)
        return 1

    print("PASS: No missing files, no Math.random, no localStorage in JS, no hardcoded secrets, balanced Kotlin braces")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
