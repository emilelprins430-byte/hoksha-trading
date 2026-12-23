#!/usr/bin/env python3
"""Python safety and backend checks for HOKSHA v1.8.2."""
import os
import py_compile
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "mt5_connector"))
sys.path.insert(0, str(ROOT / "backend_proxy"))
import hoksha_mt5_demo_bridge as mt5
import server as proxy_server
import vercel_app
from fastapi.testclient import TestClient


def test(condition, message):
    if not condition:
        raise AssertionError(message)
    print("PASS:", message)


def main():
    for rel in [
        "backend_proxy/server.py", "backend_proxy/vercel_app.py",
        "mt5_connector/hoksha_mt5_demo_bridge.py", "tests/audit_project.py"
    ]:
        py_compile.compile(str(ROOT / rel), doraise=True)
        print("PASS: py_compile", rel)

    os.environ["HOKSHA_MT5_ALLOW_LIVE"] = "0"
    live_disabled = mt5.validate_order_intent(
        mt5.OrderIntent("XAUUSD", "BUY", 0.01, 2600, account_mode="LIVE",
                        user_explicit_live_approval=True, safety_tests_passed=True,
                        confirmation_token="test"),
        actual_mode="LIVE", live_token_valid=True)
    test(live_disabled.get("error") == "SERVER_LIVE_DISABLED", "LIVE remains blocked until server-side switch is enabled")

    os.environ["HOKSHA_MT5_ALLOW_LIVE"] = "1"
    mismatch = mt5.validate_order_intent(mt5.OrderIntent("XAUUSD", "BUY", 0.01, 2600, account_mode="DEMO"), actual_mode="LIVE")
    test(mismatch.get("error") == "ACCOUNT_MODE_MISMATCH", "DEMO requests are rejected on an actual LIVE account")

    mismatch2 = mt5.validate_order_intent(mt5.OrderIntent("XAUUSD", "BUY", 0.01, 2600, account_mode="LIVE"), actual_mode="DEMO")
    test(mismatch2.get("error") == "ACCOUNT_MODE_MISMATCH", "LIVE requests are rejected on an actual DEMO account")

    no_approval = mt5.validate_order_intent(mt5.OrderIntent("XAUUSD", "BUY", 0.01, 2600, account_mode="LIVE"), actual_mode="LIVE", live_token_valid=False)
    test(no_approval.get("error") == "LIVE_CONFIRMATION_REQUIRED", "LIVE requires explicit approval and a server-issued one-use token")

    no_sl = mt5.validate_order_intent(mt5.OrderIntent("XAUUSD", "BUY", 0.01, 0, account_mode="DEMO"), actual_mode="DEMO")
    test(no_sl.get("error") == "STOP_LOSS_REQUIRED", "every order requires a valid stop loss")

    valid_live = mt5.validate_order_intent(
        mt5.OrderIntent("XAUUSD", "BUY", 0.01, 2600, account_mode="LIVE",
                        user_explicit_live_approval=True, safety_tests_passed=True,
                        confirmation_token="one-use"), actual_mode="LIVE", live_token_valid=True)
    test(valid_live.get("ok") is True, "LIVE validation passes only with server switch, real account, approval and valid token")

    valid_demo = mt5.validate_order_intent(mt5.OrderIntent("XAUUSD", "SELL", 0.01, 2700, account_mode="DEMO"), actual_mode="DEMO")
    test(valid_demo.get("ok") is True, "DEMO validation passes only on an actual DEMO account")

    token = mt5.issue_live_token(12345)
    test(mt5.consume_live_token(token, 12345) is True, "LIVE token is accepted once for its bound account")
    test(mt5.consume_live_token(token, 12345) is False, "LIVE token cannot be replayed")
    token2 = mt5.issue_live_token(12345)
    test(mt5.consume_live_token(token2, 99999) is False, "LIVE token cannot be used by another account")

    safe_risk = mt5.validate_account_risk(-50.0, 10000.0, -100.0, 1.0, 3.0)
    test(safe_risk.get("ok") is True, "server risk calculator accepts loss inside per-trade and daily limits")
    excessive_trade = mt5.validate_account_risk(-150.0, 10000.0, 0.0, 1.0, 3.0)
    test(excessive_trade.get("error") == "PER_TRADE_RISK_LIMIT", "server rejects stop-loss risk above per-trade cap")
    daily_breach = mt5.validate_account_risk(-20.0, 10000.0, -310.0, 1.0, 3.0)
    test(daily_breach.get("error") == "DAILY_LOSS_LIMIT", "server blocks orders when realized plus floating daily loss breaches limit")
    unknown_risk = mt5.validate_account_risk(None, 10000.0, 0.0, 1.0, 3.0)
    test(unknown_risk.get("error") == "RISK_CALCULATION_FAILED", "server fails closed when broker risk calculation is unavailable")

    os.environ["HOKSHA_APP_TOKEN"] = "unit-test-token"
    test(proxy_server.app_token_valid("Bearer unit-test-token") is True, "backend validates application bearer token")
    test(proxy_server.app_token_valid("Bearer wrong-token") is False, "backend rejects wrong application token")

    from types import SimpleNamespace
    fresh_tick = mt5.validate_market_tick(SimpleNamespace(bid=2650.0, ask=2650.1, time=1000), now_epoch=1005, max_age_seconds=30)
    test(fresh_tick.get("ok") is True, "server accepts a valid fresh bid/ask tick")
    stale_tick = mt5.validate_market_tick(SimpleNamespace(bid=2650.0, ask=2650.1, time=900), now_epoch=1000, max_age_seconds=30)
    test(stale_tick.get("error") == "STALE_MARKET_TICK", "server rejects stale broker ticks before an order")
    crossed_tick = mt5.validate_market_tick(SimpleNamespace(bid=2651.0, ask=2650.1, time=1000), now_epoch=1000, max_age_seconds=30)
    test(crossed_tick.get("error") == "INVALID_MARKET_TICK", "server rejects invalid bid/ask quotes")

    os.environ["HOKSHA_APP_TOKEN"] = "unit-test-token"
    api = TestClient(vercel_app.app)
    test(api.get("/health").status_code == 200, "Vercel FastAPI health endpoint responds")
    test(api.get("/api/twelvedata/price?symbol=XAU/USD").status_code == 401, "Vercel price endpoint rejects anonymous requests")
    invalid_symbol = api.get("/api/twelvedata/price?symbol=INVALID", headers={"Authorization": "Bearer unit-test-token"})
    test(invalid_symbol.status_code == 400, "Vercel price endpoint rejects unsupported symbols")
    os.environ.pop("HOKSHA_MT5_ALLOW_LIVE", None)
    print("ALL_PY_TESTS_PASSED=22")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
