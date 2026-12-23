#!/usr/bin/env python3
"""Fast audit of the repair overlay itself; the full audit runs after overlay in CI."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
required = [
    ".github/workflows/build_apk.yml", "README_AR.md", "apply_auxiliary_fixes.py",
    "app/src/main/assets/index.html", "app/src/main/assets/js/app.js",
    "app/src/main/assets/js/data_provider.js", "app/src/main/assets/js/news_module.js",
    "app/src/main/assets/js/risk_manager.js", "app/src/main/java/com/hoksha/aitrader/MainActivity.kt",
    "app/src/main/java/com/hoksha/aitrader/BridgeRequestFactory.kt",
    "backend_proxy/server.py", "backend_proxy/vercel_app.py",
    "mt5_connector/hoksha_mt5_demo_bridge.py", "tests/run_py_tests.py",
    "tests/run_repair_js_tests.js", "tests/audit_project.py", "docs/TEST_REPORT_v1_8_2.md",
    "pyproject.toml", "vercel.json",
]
missing = [item for item in required if not (ROOT / item).is_file()]
if missing:
    raise SystemExit("Missing patch files: " + ", ".join(missing))
html_path = ROOT / "app/src/main/assets/index.html"
html = html_path.read_text(encoding="utf-8")
if "<!DOCTYPE HTML>" not in html[:100].upper() or "</html>" not in html.lower():
    raise SystemExit("The replacement HTML document is incomplete.")
expected_scripts = ["market_registry.js", "analysis_engine.js", "risk_manager.js", "paper_trading.js", "data_provider.js", "news_module.js", "chart_renderer.js", "app.js"]
found_scripts = re.findall(r'<script[^>]+src=["\']([^"\']+)', html, re.I)
if [Path(x).name for x in found_scripts] != expected_scripts:
    raise SystemExit("HTML script reference order or module names do not match the app bundle.")
app_js = (ROOT / "app/src/main/assets/js/app.js").read_text(encoding="utf-8")
html_ids = set(re.findall(r'\bid=["\']([^"\']+)', html))
used_ids = set(re.findall(r"el\(['\"]([^'\"]+)['\"]\)", app_js))
if used_ids - html_ids:
    raise SystemExit("app.js references missing HTML IDs: " + ", ".join(sorted(used_ids - html_ids)))
bridge = (ROOT / "mt5_connector/hoksha_mt5_demo_bridge.py").read_text(encoding="utf-8")
if 'env("HOKSHA_MT5_ALLOW_LIVE", "0")' not in bridge:
    raise SystemExit("LIVE must remain disabled by default.")
workflow = (ROOT / ".github/workflows/build_apk.yml").read_text(encoding="utf-8")
for command in ("node tests/run_js_tests.js", "python tests/run_py_tests.py", "python tests/audit_project.py", "gradle assembleDebug"):
    if command not in workflow:
        raise SystemExit("CI is missing required check: " + command)
print(f"PASS: {len(required)} patch files; complete HTML; {len(found_scripts)} JS modules; {len(used_ids)} UI IDs; LIVE default remains OFF; CI stages verified")
