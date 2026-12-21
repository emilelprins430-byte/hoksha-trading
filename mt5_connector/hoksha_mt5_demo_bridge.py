#!/usr/bin/env python3
"""
HOKSHA PRO v2 — MT5 Bridge Server (v1.8.1).

Supports BOTH DEMO and LIVE modes with strict, explicit safety gates:
- Default mode: DEMO ONLY.
- LIVE execution is rejected UNLESS ALL THREE hold:
    1. Server environment variable HOKSHA_MT5_ALLOW_LIVE=1 is explicitly set.
    2. Order payload has user_explicit_live_approval=True and safety_tests_passed=True.
    3. Order payload includes a non-empty confirmation_token.
- Uses optional `MetaTrader5` Python package when installed (Windows MT5 terminal).
  Never fabricates executed tickets when MT5 is unavailable.
- Authenticates HTTP requests with Bearer token from HOKSHA_MT5_BRIDGE_TOKEN.
"""

from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, HTTPServer
import hmac
import json
import os
import sys
from typing import Any, Dict

ALLOWED_ACCOUNT_MODE = "DEMO"


def is_server_live_enabled() -> bool:
    return os.environ.get("HOKSHA_MT5_ALLOW_LIVE", "0").strip() == "1"


def try_import_mt5():
    try:
        import MetaTrader5 as mt5  # type: ignore
        return mt5
    except ImportError:
        return None


@dataclass(frozen=True)
class OrderIntent:
    symbol: str
    side: str
    volume: float
    stop_loss: float = 0.0
    take_profit: float = 0.0
    account_mode: str = "DEMO"
    user_explicit_live_approval: bool = False
    safety_tests_passed: bool = False
    confirmation_token: str = ""


def validate_order_intent(intent: OrderIntent) -> Dict[str, Any]:
    mode = (intent.account_mode or "DEMO").strip().upper()
    side = (intent.side or "").strip().upper()

    if side not in ("BUY", "SELL"):
        return {"ok": False, "blocked": True, "error": "INVALID_SIDE", "message_ar": "اتجاه الأمر يجب أن يكون BUY أو SELL"}

    if intent.volume <= 0:
        return {"ok": False, "blocked": True, "error": "INVALID_VOLUME", "message_ar": "حجم الصفقة يجب أن يكون أكبر من صفر"}

    if mode == "DEMO":
        return {
            "ok": True,
            "blocked": False,
            "account_mode": "DEMO",
            "executed": False,
            "message_ar": "طلب DEMO صالح للمعالجة عبر طرفية MT5 التجريبية.",
        }

    # Strict gate for LIVE / REAL
    if mode in ("LIVE", "REAL"):
        if not is_server_live_enabled():
            return {
                "ok": False,
                "blocked": True,
                "error": "SERVER_LIVE_DISABLED",
                "message_ar": "مرفوض: الخادم غير مهيأ للتداول الحقيقي (اضبط HOKSHA_MT5_ALLOW_LIVE=1 يدوياً على الخادم).",
            }
        if not intent.user_explicit_live_approval or not intent.safety_tests_passed or not intent.confirmation_token.strip():
            return {
                "ok": False,
                "blocked": True,
                "error": "LIVE_CONFIRMATION_REQUIRED",
                "message_ar": "مرفوض: الأمر الحقيقي يتطلب موافقة صريحة واختبارات أمان مكتملة ورمز تأكيد.",
            }
        if intent.stop_loss <= 0:
            return {
                "ok": False,
                "blocked": True,
                "error": "STOP_LOSS_REQUIRED",
                "message_ar": "مرفوض: الأمر الحقيقي يتطلب تحديد وقف خسارة (SL).",
            }
        return {
            "ok": True,
            "blocked": False,
            "account_mode": "LIVE",
            "executed": False,
            "message_ar": "اجتاز الأمر الحقيقي فحص الأمان — جاهز للإرسال إلى طرفية MT5 الفعلية عند اتصالها.",
        }

    return {"ok": False, "blocked": True, "error": "UNKNOWN_ACCOUNT_MODE", "message_ar": "نوع الحساب غير معروف."}


class MT5BridgeHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:
        return

    def _send_json(self, code: int, payload: Dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _authorized(self) -> bool:
        expected = os.environ.get("HOKSHA_MT5_BRIDGE_TOKEN", "").strip()
        if not expected:
            return False
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return False
        supplied = auth[7:].strip()
        return hmac.compare_digest(supplied, expected)

    def do_GET(self) -> None:
        if self.path == "/health":
            mt5 = try_import_mt5()
            self._send_json(200, {
                "ok": True,
                "service": "hoksha-mt5-bridge",
                "version": "1.8.1",
                "live_enabled_on_server": is_server_live_enabled(),
                "mt5_package_installed": mt5 is not None,
                "token_configured": bool(os.environ.get("HOKSHA_MT5_BRIDGE_TOKEN", "").strip()),
            })
            return

        if not self._authorized():
            self._send_json(401, {"ok": False, "error": "UNAUTHORIZED", "message_ar": "رمز المصادقة (Bearer Token) غير صالح أو غير مضبوط على الخادم."})
            return

        mt5 = try_import_mt5()
        if mt5 is None:
            self._send_json(503, {"ok": False, "error": "MT5_PACKAGE_NOT_INSTALLED", "message_ar": "حزمة MetaTrader5 غير مثبتة على هذا الخادم (يلزم بيئة Windows مع MT5)."})
            return

        if self.path == "/account":
            info = mt5.account_info()
            if info is None:
                self._send_json(503, {"ok": False, "error": "MT5_NOT_CONNECTED", "message_ar": "تعذر قراءة بيانات الحساب من طرفية MT5."})
                return
            self._send_json(200, {
                "ok": True,
                "login": info.login,
                "server": info.server,
                "currency": info.currency,
                "balance": info.balance,
                "equity": info.equity,
                "margin": info.margin,
                "margin_free": info.margin_free,
                "trade_mode": "DEMO" if info.trade_mode == 0 else "LIVE",
            })
            return

        if self.path == "/positions":
            pos = mt5.positions_get() or []
            items = [
                {
                    "ticket": p.ticket,
                    "symbol": p.symbol,
                    "type": "BUY" if p.type == 0 else "SELL",
                    "volume": p.volume,
                    "price_open": p.price_open,
                    "sl": p.sl,
                    "tp": p.tp,
                    "profit": p.profit,
                }
                for p in pos
            ]
            self._send_json(200, {"ok": True, "positions": items})
            return

        self._send_json(404, {"ok": False, "error": "NOT_FOUND"})

    def do_POST(self) -> None:
        if self.path != "/order":
            self._send_json(404, {"ok": False, "error": "NOT_FOUND"})
            return
        if not self._authorized():
            self._send_json(401, {"ok": False, "error": "UNAUTHORIZED", "message_ar": "رمز المصادقة غير صالح."})
            return
        length = int(self.headers.get("Content-Length", "0") or "0")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(400, {"ok": False, "error": "INVALID_JSON"})
            return

        intent = OrderIntent(
            symbol=str(data.get("symbol", "XAUUSD")),
            side=str(data.get("side", "")),
            volume=float(data.get("volume", 0) or 0),
            stop_loss=float(data.get("stop_loss", 0) or 0),
            take_profit=float(data.get("take_profit", 0) or 0),
            account_mode=str(data.get("account_mode", "DEMO")),
            user_explicit_live_approval=bool(data.get("user_explicit_live_approval", False)),
            safety_tests_passed=bool(data.get("safety_tests_passed", False)),
            confirmation_token=str(data.get("confirmation_token", "")),
        )
        check = validate_order_intent(intent)
        if not check["ok"]:
            self._send_json(403, check)
            return

        mt5 = try_import_mt5()
        if mt5 is None:
            self._send_json(503, {
                "ok": False,
                "validated": True,
                "executed": False,
                "error": "MT5_PACKAGE_NOT_INSTALLED",
                "message_ar": "اجتاز الأمر فحص الأمان لكن طرفية MetaTrader5 غير متوفرة على هذا الخادم.",
            })
            return

        order_type = mt5.ORDER_TYPE_BUY if intent.side.upper() == "BUY" else mt5.ORDER_TYPE_SELL
        tick = mt5.symbol_info_tick(intent.symbol)
        if tick is None:
            self._send_json(404, {"ok": False, "error": "SYMBOL_NOT_AVAILABLE", "message_ar": f"الرمز {intent.symbol} غير متاح في MT5."})
            return
        price = tick.ask if intent.side.upper() == "BUY" else tick.bid
        req = {
            "action": mt5.TRADE_ACTION_DEAL,
            "symbol": intent.symbol,
            "volume": intent.volume,
            "type": order_type,
            "price": price,
            "sl": intent.stop_loss,
            "tp": intent.take_profit,
            "comment": "HOKSHA PRO v2",
            "type_time": mt5.ORDER_TIME_GTC,
            "type_filling": mt5.ORDER_FILLING_IOC,
        }
        result = mt5.order_send(req)
        self._send_json(200, {
            "ok": bool(result and result.retcode == mt5.TRADE_RETCODE_DONE),
            "executed": bool(result and result.retcode == mt5.TRADE_RETCODE_DONE),
            "account_mode": intent.account_mode.upper(),
            "retcode": getattr(result, "retcode", None),
            "order": getattr(result, "order", None),
        })


def main() -> int:
    host = os.environ.get("HOKSHA_MT5_HOST", "127.0.0.1")
    port = int(os.environ.get("HOKSHA_MT5_PORT", "8790"))
    server = HTTPServer((host, port), MT5BridgeHandler)
    print(f"HOKSHA MT5 Bridge v1.8.1 listening on http://{host}:{port} (live_enabled={is_server_live_enabled()})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
