#!/usr/bin/env python3
"""Automated Python & MT5 dual-mode safety tests for HOKSHA PRO v2 v1.8.1."""
import os
import py_compile
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "mt5_connector"))
sys.path.insert(0, os.path.join(ROOT, "backend_proxy"))

import hoksha_mt5_demo_bridge as mt5
import server as proxy_server


def main() -> int:
    for rel in [
        os.path.join("backend_proxy", "server.py"),
        os.path.join("mt5_connector", "hoksha_mt5_demo_bridge.py"),
        os.path.join("tests", "audit_project.py"),
    ]:
        py_compile.compile(os.path.join(ROOT, rel), doraise=True)
        print(f"PASS: py_compile {rel}")

    # 1. Default server-side LIVE flag is OFF -> LIVE rejected
    os.environ["HOKSHA_MT5_ALLOW_LIVE"] = "0"
    blocked = mt5.validate_order_intent(
        mt5.OrderIntent(
            symbol="XAUUSD", side="BUY", volume=0.1, stop_loss=2600,
            account_mode="LIVE", user_explicit_live_approval=True,
            safety_tests_passed=True, confirmation_token="LIVE-TEST"
        )
    )
    assert blocked["ok"] is False and blocked["blocked"] is True and blocked["error"] == "SERVER_LIVE_DISABLED"
    print("PASS: MT5 blocks LIVE when HOKSHA_MT5_ALLOW_LIVE is unset/0")

    # 2. Even with server LIVE flag ON, missing confirmation or SL is rejected
    os.environ["HOKSHA_MT5_ALLOW_LIVE"] = "1"
    no_sl = mt5.validate_order_intent(
        mt5.OrderIntent(
            symbol="XAUUSD", side="BUY", volume=0.1, stop_loss=0,
            account_mode="LIVE", user_explicit_live_approval=True,
            safety_tests_passed=True, confirmation_token="LIVE-TEST"
        )
    )
    assert no_sl["ok"] is False and no_sl["error"] == "STOP_LOSS_REQUIRED"
    print("PASS: MT5 blocks LIVE without stop loss")

    no_tok = mt5.validate_order_intent(
        mt5.OrderIntent(
            symbol="XAUUSD", side="BUY", volume=0.1, stop_loss=2600,
            account_mode="LIVE", user_explicit_live_approval=True,
            safety_tests_passed=True, confirmation_token=""
        )
    )
    assert no_tok["ok"] is False and no_tok["error"] == "LIVE_CONFIRMATION_REQUIRED"
    print("PASS: MT5 blocks LIVE without confirmation token")

    ok_live = mt5.validate_order_intent(
        mt5.OrderIntent(
            symbol="XAUUSD", side="BUY", volume=0.1, stop_loss=2600,
            account_mode="LIVE", user_explicit_live_approval=True,
            safety_tests_passed=True, confirmation_token="LIVE-CONFIRMED-123"
        )
    )
    assert ok_live["ok"] is True and ok_live["account_mode"] == "LIVE"
    print("PASS: MT5 validates LIVE only when server flag + approvals + token + SL are all present")

    # Restore safe default
    os.environ["HOKSHA_MT5_ALLOW_LIVE"] = "0"

    # 3. DEMO works cleanly without live execution
    demo_res = mt5.validate_order_intent(mt5.OrderIntent(symbol="XAUUSD", side="BUY", volume=0.1, account_mode="DEMO"))
    assert demo_res["ok"] is True and demo_res["executed"] is False and demo_res["account_mode"] == "DEMO"
    print("PASS: MT5 DEMO validation succeeds")

    # 4. Backend proxy never exposes key when unset
    os.environ.pop("TWELVE_DATA_API_KEY", None)
    assert proxy_server.get_env_key("TWELVE_DATA_API_KEY") == ""
    print("PASS: Backend proxy handles missing API key cleanly")

    print("\nALL_PY_TESTS_PASSED=9")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
