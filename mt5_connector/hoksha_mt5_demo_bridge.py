#!/usr/bin/env python3
"""HOKSHA MT5 bridge with server-verified account mode and one-use LIVE approval."""
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hmac
import json
import math
import os
import secrets
import sys
import threading
import time
from datetime import datetime, timezone
from typing import Any, Dict, Optional

MAX_BODY_BYTES = 8192
LIVE_TOKENS: Dict[str, tuple] = {}
LIVE_TOKENS_LOCK = threading.Lock()


def env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


def is_server_live_enabled() -> bool:
    return env("HOKSHA_MT5_ALLOW_LIVE", "0") == "1"


def try_import_mt5():
    try:
        import MetaTrader5 as mt5  # type: ignore
        return mt5
    except ImportError:
        return None


def actual_account_mode(mt5, info) -> str:
    mode = int(getattr(info, "trade_mode", -1))
    if mode == int(getattr(mt5, "ACCOUNT_TRADE_MODE_DEMO", 0)):
        return "DEMO"
    if mode == int(getattr(mt5, "ACCOUNT_TRADE_MODE_REAL", 2)):
        return "LIVE"
    if mode == int(getattr(mt5, "ACCOUNT_TRADE_MODE_CONTEST", 1)):
        return "CONTEST"
    return "UNKNOWN"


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


def validate_order_intent(intent: OrderIntent, actual_mode: str = "DEMO", live_token_valid: bool = False) -> Dict[str, Any]:
    mode = str(intent.account_mode or "DEMO").strip().upper()
    side = str(intent.side or "").strip().upper()
    if mode not in ("DEMO", "LIVE"):
        return {"ok": False, "blocked": True, "error": "UNKNOWN_ACCOUNT_MODE", "message_ar": "نوع الحساب غير مسموح؛ DUAL غير مدعوم."}
    if actual_mode != mode:
        return {"ok": False, "blocked": True, "error": "ACCOUNT_MODE_MISMATCH", "message_ar": "نوع الحساب الفعلي في MT5 لا يطابق نوع الحساب المطلوب."}
    if side not in ("BUY", "SELL"):
        return {"ok": False, "blocked": True, "error": "INVALID_SIDE", "message_ar": "اتجاه الأمر يجب أن يكون BUY أو SELL."}
    if not math.isfinite(intent.volume) or intent.volume <= 0:
        return {"ok": False, "blocked": True, "error": "INVALID_VOLUME", "message_ar": "حجم الصفقة يجب أن يكون رقماً أكبر من صفر."}
    if not math.isfinite(intent.stop_loss) or intent.stop_loss <= 0:
        return {"ok": False, "blocked": True, "error": "STOP_LOSS_REQUIRED", "message_ar": "كل أمر يتطلب وقف خسارة صالحاً."}
    if mode == "DEMO":
        return {"ok": True, "blocked": False, "account_mode": "DEMO", "message_ar": "تم اجتياز التحقق؛ سيُرسل الأمر إلى حساب DEMO المتصل فقط."}
    if not is_server_live_enabled():
        return {"ok": False, "blocked": True, "error": "SERVER_LIVE_DISABLED", "message_ar": "التداول الحقيقي غير مفعل في إعدادات الخادم."}
    if not intent.user_explicit_live_approval or not intent.safety_tests_passed or not live_token_valid:
        return {"ok": False, "blocked": True, "error": "LIVE_CONFIRMATION_REQUIRED", "message_ar": "يلزم رمز موافقة خادمي صالح لمرة واحدة مع التأكيد الصريح."}
    return {"ok": True, "blocked": False, "account_mode": "LIVE", "message_ar": "اجتاز الأمر التحقق الخادمي وحساب LIVE الفعلي."}


def validate_market_tick(tick, now_epoch: Optional[float] = None, max_age_seconds: float = 30.0) -> Dict[str, Any]:
    if tick is None:
        return {"ok": False, "error": "NO_MARKET_TICK"}
    try:
        bid = float(getattr(tick, "bid", 0.0))
        ask = float(getattr(tick, "ask", 0.0))
        timestamp = float(getattr(tick, "time", 0.0) or 0.0)
        if timestamp <= 0:
            timestamp_ms = float(getattr(tick, "time_msc", 0.0) or 0.0)
            timestamp = timestamp_ms / 1000.0 if timestamp_ms > 0 else 0.0
    except (TypeError, ValueError):
        return {"ok": False, "error": "INVALID_MARKET_TICK"}
    now = time.time() if now_epoch is None else float(now_epoch)
    age = now - timestamp
    if not (math.isfinite(bid) and math.isfinite(ask) and bid > 0 and ask >= bid and math.isfinite(age)):
        return {"ok": False, "error": "INVALID_MARKET_TICK"}
    if timestamp <= 0 or age < -5 or age > max_age_seconds:
        return {"ok": False, "error": "STALE_MARKET_TICK", "age_seconds": age}
    return {"ok": True, "bid": bid, "ask": ask, "age_seconds": age}


def validate_account_risk(estimated_loss: Optional[float], balance: float, daily_pnl: float,
                          max_risk_pct: float = 1.0, daily_loss_pct: float = 3.0,
                          daily_start_balance: Optional[float] = None) -> Dict[str, Any]:
    daily_base = float(daily_start_balance) if daily_start_balance is not None else float(balance)
    values = (balance, daily_pnl, max_risk_pct, daily_loss_pct, daily_base)
    if any(not math.isfinite(float(value)) for value in values) or balance <= 0:
        return {"ok": False, "error": "INVALID_RISK_INPUT", "message_ar": "بيانات الرصيد أو المخاطرة غير صالحة."}
    if not (0.01 <= max_risk_pct <= 2.0) or not (0.1 <= daily_loss_pct <= 5.0):
        return {"ok": False, "error": "UNSAFE_SERVER_RISK_CONFIG", "message_ar": "حدود المخاطر على الخادم خارج النطاق المسموح."}
    if estimated_loss is None or not math.isfinite(float(estimated_loss)) or float(estimated_loss) >= 0:
        return {"ok": False, "error": "RISK_CALCULATION_FAILED", "message_ar": "تعذر حساب خسارة وقف الخسارة بعملة الحساب."}
    per_trade_budget = float(balance) * float(max_risk_pct) / 100.0
    if daily_base <= 0:
        return {"ok": False, "error": "INVALID_RISK_INPUT", "message_ar": "رصيد بداية اليوم غير صالح."}
    daily_limit = daily_base * float(daily_loss_pct) / 100.0
    if abs(float(estimated_loss)) > per_trade_budget:
        return {"ok": False, "error": "PER_TRADE_RISK_LIMIT", "estimated_loss": abs(float(estimated_loss)),
                "risk_budget": per_trade_budget, "message_ar": "الخسارة المحتملة تتجاوز حد المخاطرة لكل صفقة."}
    if float(daily_pnl) <= -daily_limit:
        return {"ok": False, "error": "DAILY_LOSS_LIMIT", "daily_pnl": float(daily_pnl),
                "daily_loss_limit": daily_limit, "message_ar": "تم بلوغ حد الخسارة اليومية شاملاً الخسائر العائمة."}
    return {"ok": True, "estimated_loss": abs(float(estimated_loss)), "risk_budget": per_trade_budget,
            "daily_pnl": float(daily_pnl), "daily_loss_limit": daily_limit}


def issue_live_token(login: int) -> str:
    token = secrets.token_urlsafe(32)
    with LIVE_TOKENS_LOCK:
        now = time.monotonic()
        expired = [k for k, value in LIVE_TOKENS.items() if value[1] <= now]
        for key in expired:
            LIVE_TOKENS.pop(key, None)
        LIVE_TOKENS[token] = (int(login), now + 60)
    return token


def consume_live_token(token: str, login: int) -> bool:
    if not token:
        return False
    with LIVE_TOKENS_LOCK:
        record = LIVE_TOKENS.pop(token, None)  # Always one-use, even on a failed order.
    return bool(record and record[0] == int(login) and record[1] > time.monotonic())


class MT5BridgeHandler(BaseHTTPRequestHandler):
    server_version = "HOKSHA-MT5/1.8.2"

    def log_message(self, _format, *_args):
        return

    def _send_json(self, code: int, payload: Dict[str, Any]):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _authorized(self) -> bool:
        expected = env("HOKSHA_MT5_BRIDGE_TOKEN")
        supplied_header = self.headers.get("Authorization", "")
        if not expected or not supplied_header.startswith("Bearer ") or not hmac.compare_digest(supplied_header[7:].strip(), expected):
            self._send_json(401, {"ok": False, "error": "UNAUTHORIZED", "message_ar": "رمز مصادقة جسر MT5 غير صحيح."})
            return False
        return True

    def _read_body(self) -> Optional[dict]:
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
        except ValueError:
            self._send_json(400, {"ok": False, "error": "INVALID_CONTENT_LENGTH"})
            return None
        if length <= 0 or length > MAX_BODY_BYTES:
            self._send_json(413, {"ok": False, "error": "BODY_TOO_LARGE_OR_EMPTY"})
            return None
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(data, dict):
                raise ValueError("JSON object required")
            return data
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError):
            self._send_json(400, {"ok": False, "error": "INVALID_JSON"})
            return None

    def _mt5_account(self):
        mt5 = try_import_mt5()
        if mt5 is None:
            self._send_json(503, {"ok": False, "error": "MT5_PACKAGE_NOT_INSTALLED", "message_ar": "حزمة MetaTrader5 غير مثبتة؛ يلزم Windows مع طرفية MT5 تعمل."})
            return None, None
        info = mt5.account_info()
        if info is None:
            self._send_json(503, {"ok": False, "error": "MT5_NOT_CONNECTED", "message_ar": "لا توجد جلسة حساب نشطة في طرفية MT5."})
            return mt5, None
        return mt5, info

    def do_GET(self):
        if self.path == "/health":
            self._send_json(200, {"ok": True, "service": "hoksha-mt5-bridge", "version": "1.8.2", "mt5_package_installed": try_import_mt5() is not None})
            return
        if not self._authorized():
            return
        mt5, info = self._mt5_account()
        if info is None:
            return
        mode = actual_account_mode(mt5, info)
        if self.path == "/account":
            self._send_json(200, {
                "ok": True, "login": int(info.login), "server": str(info.server), "currency": str(info.currency),
                "balance": float(info.balance), "equity": float(info.equity), "margin": float(info.margin),
                "margin_free": float(info.margin_free), "trade_mode": mode,
                "trade_allowed": bool(getattr(info, "trade_allowed", False)),
                "trade_expert": bool(getattr(info, "trade_expert", False))
            })
            return
        if self.path == "/positions":
            positions = mt5.positions_get() or []
            items = [{"ticket": int(p.ticket), "symbol": str(p.symbol), "type": "BUY" if p.type == 0 else "SELL",
                      "volume": float(p.volume), "price_open": float(p.price_open), "sl": float(p.sl),
                      "tp": float(p.tp), "profit": float(p.profit)} for p in positions]
            self._send_json(200, {"ok": True, "account_mode": mode, "positions": items})
            return
        self._send_json(404, {"ok": False, "error": "NOT_FOUND"})

    def do_POST(self):
        if not self._authorized():
            return
        if self.path not in ("/order", "/live/arm"):
            self._send_json(404, {"ok": False, "error": "NOT_FOUND"})
            return
        data = self._read_body()
        if data is None:
            return
        mt5, info = self._mt5_account()
        if info is None:
            return
        actual_mode = actual_account_mode(mt5, info)
        if not bool(getattr(info, "trade_allowed", False)) or not bool(getattr(info, "trade_expert", False)):
            self._send_json(403, {"ok": False, "error": "ACCOUNT_TRADING_DISABLED", "message_ar": "التداول أو التداول الآلي غير مسموح في الحساب المتصل."})
            return

        if self.path == "/live/arm":
            if not is_server_live_enabled():
                self._send_json(403, {"ok": False, "error": "SERVER_LIVE_DISABLED", "message_ar": "لم يتم فتح بوابة LIVE في إعدادات الخادم."})
                return
            if actual_mode != "LIVE":
                self._send_json(403, {"ok": False, "error": "REAL_ACCOUNT_REQUIRED", "message_ar": "لا يمكن تسليح LIVE إلا عند الاتصال بحساب REAL فعلي."})
                return
            if str(data.get("phrase", "")).strip().upper() != "LIVE" or data.get("risk_acknowledged") is not True or data.get("safety_checklist_passed") is not True:
                self._send_json(400, {"ok": False, "error": "EXPLICIT_APPROVAL_REQUIRED", "message_ar": "التأكيد الصريح وقائمة فحص المخاطر مطلوبان."})
                return
            token = issue_live_token(int(info.login))
            self._send_json(200, {"ok": True, "account_mode": "LIVE", "confirmation_token": token, "expires_in_seconds": 60,
                                  "message_ar": "تم تسليح أمر LIVE واحد لمدة 60 ثانية فقط."})
            return

        try:
            volume = float(data.get("volume", 0) or 0)
            stop_loss = float(data.get("stop_loss", 0) or 0)
            take_profit = float(data.get("take_profit", 0) or 0)
        except (TypeError, ValueError):
            self._send_json(400, {"ok": False, "error": "INVALID_NUMERIC_FIELDS"})
            return
        intent = OrderIntent(
            symbol=str(data.get("symbol", "")), side=str(data.get("side", "")), volume=volume,
            stop_loss=stop_loss, take_profit=take_profit, account_mode=str(data.get("account_mode", "DEMO")),
            user_explicit_live_approval=data.get("user_explicit_live_approval") is True,
            safety_tests_passed=data.get("safety_tests_passed") is True,
            confirmation_token=str(data.get("confirmation_token", ""))
        )
        token_valid = consume_live_token(intent.confirmation_token, int(info.login)) if intent.account_mode.upper() == "LIVE" else False
        check = validate_order_intent(intent, actual_mode=actual_mode, live_token_valid=token_valid)
        if not check["ok"]:
            self._send_json(403, check)
            return

        allowed_symbols = {s.strip().upper() for s in env("HOKSHA_MT5_ALLOWED_SYMBOLS", "XAUUSD,EURUSD,GBPUSD,USDJPY").split(",") if s.strip()}
        symbol = intent.symbol.strip().upper()
        if symbol not in allowed_symbols:
            self._send_json(400, {"ok": False, "error": "SYMBOL_NOT_ALLOWED", "message_ar": "رمز الأداة غير موجود في قائمة السماح على الخادم."})
            return
        info_symbol = mt5.symbol_info(symbol)
        if info_symbol is None or not mt5.symbol_select(symbol, True):
            self._send_json(404, {"ok": False, "error": "SYMBOL_NOT_AVAILABLE", "message_ar": "الأداة غير متاحة في خادم الوسيط."})
            return
        min_volume = float(info_symbol.volume_min)
        max_volume = min(float(info_symbol.volume_max), float(env("HOKSHA_MT5_MAX_VOLUME", "0.10")))
        step = float(info_symbol.volume_step)
        max_live = float(env("HOKSHA_MT5_MAX_LIVE_VOLUME", "0.05"))
        if intent.account_mode.upper() == "LIVE":
            max_volume = min(max_volume, max_live)
        if volume < min_volume or volume > max_volume or step <= 0 or not math.isclose(volume / step, round(volume / step), rel_tol=0, abs_tol=1e-7):
            self._send_json(400, {"ok": False, "error": "VOLUME_OUT_OF_LIMITS", "message_ar": "حجم اللوت لا يطابق الحد الأدنى أو الأعلى أو خطوة اللوت المسموحة.",
                                  "volume_min": min_volume, "volume_max": max_volume, "volume_step": step})
            return

        tick = mt5.symbol_info_tick(symbol)
        tick_check = validate_market_tick(tick, max_age_seconds=float(env("HOKSHA_MT5_MAX_TICK_AGE_SEC", "30")))
        if not tick_check["ok"]:
            self._send_json(503, {"ok": False, "error": tick_check["error"], "age_seconds": tick_check.get("age_seconds"),
                                  "message_ar": "سعر الوسيط مفقود أو قديم أو غير صالح؛ تم حظر الأمر."})
            return
        side = intent.side.upper()
        order_type = mt5.ORDER_TYPE_BUY if side == "BUY" else mt5.ORDER_TYPE_SELL
        price = tick_check["ask"] if side == "BUY" else tick_check["bid"]
        if (side == "BUY" and stop_loss >= price) or (side == "SELL" and stop_loss <= price):
            self._send_json(400, {"ok": False, "error": "INVALID_STOP_DIRECTION", "message_ar": "وقف الخسارة في جهة غير صحيحة."})
            return
        if take_profit > 0 and ((side == "BUY" and take_profit <= price) or (side == "SELL" and take_profit >= price)):
            self._send_json(400, {"ok": False, "error": "INVALID_TARGET_DIRECTION", "message_ar": "هدف الربح في جهة غير صحيحة."})
            return
        point = float(info_symbol.point or 0)
        stop_level = float(getattr(info_symbol, "trade_stops_level", 0) or 0) * point
        if stop_level > 0 and (abs(price - stop_loss) < stop_level or (take_profit > 0 and abs(take_profit - price) < stop_level)):
            self._send_json(400, {"ok": False, "error": "STOPS_TOO_CLOSE", "message_ar": "مسافة وقف الخسارة أو الهدف أقل من الحد الأدنى للوسيط."})
            return

        # Server-side per-order risk cap. order_calc_profit returns P/L in the account currency.
        try:
            max_risk_pct = float(env("HOKSHA_MT5_MAX_RISK_PERCENT", "1.0"))
            daily_loss_pct = float(env("HOKSHA_MT5_DAILY_MAX_LOSS_PERCENT", "3.0"))
        except ValueError:
            self._send_json(500, {"ok": False, "error": "INVALID_SERVER_RISK_CONFIG"})
            return
        estimated_loss = mt5.order_calc_profit(order_type, symbol, volume, price, stop_loss)

        # Daily realized P/L plus current floating P/L. Fail closed if history is unavailable.
        now = datetime.now(timezone.utc)
        day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        deals = mt5.history_deals_get(day_start, now)
        if deals is None:
            self._send_json(503, {"ok": False, "error": "DAILY_PNL_UNAVAILABLE", "message_ar": "تعذر التحقق من نتائج اليوم من سجل MT5؛ تم حظر الأمر."})
            return
        realized_today = sum(float(getattr(d, "profit", 0.0)) + float(getattr(d, "swap", 0.0)) + float(getattr(d, "commission", 0.0)) for d in deals)
        open_positions = mt5.positions_get() or []
        floating_today = sum(float(getattr(p, "profit", 0.0)) + float(getattr(p, "swap", 0.0)) for p in open_positions)
        daily_pnl = realized_today + floating_today
        daily_start_balance = max(1.0, float(info.balance) - realized_today)
        risk_check = validate_account_risk(estimated_loss, float(info.balance), daily_pnl, max_risk_pct, daily_loss_pct, daily_start_balance)
        if not risk_check["ok"]:
            self._send_json(403 if risk_check["error"] in ("PER_TRADE_RISK_LIMIT", "DAILY_LOSS_LIMIT") else 400, risk_check)
            return
        per_trade_budget = risk_check["risk_budget"]
        daily_limit = risk_check["daily_loss_limit"]

        request = {
            "action": mt5.TRADE_ACTION_DEAL, "symbol": symbol, "volume": volume, "type": order_type,
            "price": price, "sl": stop_loss, "tp": take_profit, "deviation": int(env("HOKSHA_MT5_DEVIATION", "20")),
            "magic": int(env("HOKSHA_MT5_MAGIC", "181802")), "comment": "HOKSHA PRO v1.8.2",
            "type_time": mt5.ORDER_TIME_GTC, "type_filling": mt5.ORDER_FILLING_IOC
        }
        # Try broker-supported market filling policies through order_check; do not guess one.
        filling_modes = []
        for attr in ("ORDER_FILLING_IOC", "ORDER_FILLING_FOK", "ORDER_FILLING_RETURN"):
            candidate = getattr(mt5, attr, None)
            if candidate is not None and candidate not in filling_modes:
                filling_modes.append(candidate)
        check_result = None
        chosen_request = None
        accepted_check_codes = (0, int(getattr(mt5, "TRADE_RETCODE_DONE", 10009)))
        for filling_mode in filling_modes:
            candidate_request = dict(request)
            candidate_request["type_filling"] = filling_mode
            candidate_check = mt5.order_check(candidate_request)
            if candidate_check is not None and int(getattr(candidate_check, "retcode", -1)) in accepted_check_codes:
                check_result = candidate_check
                chosen_request = candidate_request
                break
            check_result = candidate_check
        if chosen_request is None:
            self._send_json(400, {"ok": False, "error": "BROKER_ORDER_CHECK_FAILED", "retcode": getattr(check_result, "retcode", None),
                                  "message_ar": "رفض الوسيط فحص الأمر أو طرق التنفيذ المتاحة."})
            return
        result = mt5.order_send(chosen_request)
        retcode = int(getattr(result, "retcode", -1)) if result else -1
        done_code = int(getattr(mt5, "TRADE_RETCODE_DONE", 10009))
        partial_code = int(getattr(mt5, "TRADE_RETCODE_DONE_PARTIAL", 10010))
        executed = retcode in (done_code, partial_code)
        partial = retcode == partial_code
        self._send_json(200 if executed else 502, {
            "ok": executed, "executed": executed, "partially_executed": partial, "account_mode": actual_mode,
            "retcode": getattr(result, "retcode", None), "order": getattr(result, "order", None),
            "estimated_stop_loss": abs(float(estimated_loss)), "risk_budget": per_trade_budget,
            "daily_pnl_before_order": daily_pnl, "daily_loss_limit": daily_limit,
            "message_ar": "أكد الوسيط تنفيذ الأمر جزئياً." if partial else ("أكد الوسيط تنفيذ الأمر." if executed else "لم يؤكد الوسيط تنفيذ الأمر؛ تحقق من سجل MT5 قبل إعادة المحاولة.")
        })


def main():
    host = env("HOKSHA_MT5_HOST", "127.0.0.1")
    port = int(env("HOKSHA_MT5_PORT", "8790"))
    if not env("HOKSHA_MT5_BRIDGE_TOKEN"):
        raise SystemExit("Refusing to start: set HOKSHA_MT5_BRIDGE_TOKEN on the server.")
    if is_server_live_enabled():
        print("WARNING: LIVE gate is enabled; use only after reviewing the real-account safeguards.")
    server = ThreadingHTTPServer((host, port), MT5BridgeHandler)
    print("HOKSHA MT5 bridge 1.8.2 started; secure it behind a private HTTPS endpoint.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
