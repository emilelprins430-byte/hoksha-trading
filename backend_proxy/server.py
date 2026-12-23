#!/usr/bin/env python3
"""HOKSHA backend proxy. Run behind an HTTPS reverse proxy; secrets stay server-side."""
import hmac
import json
import os
import threading
import time
from collections import defaultdict, deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlparse
from urllib.request import Request, urlopen

MAX_BODY_BYTES = 16 * 1024
ALLOWED_SYMBOLS = {"XAU/USD", "EUR/USD", "GBP/USD", "USD/JPY", "SPX", "AAPL"}
ALLOWED_INTERVALS = {"1min", "5min", "15min", "30min", "1h", "4h", "1day"}
RATE_LIMIT = 60
RATE_WINDOW_SECONDS = 60
_REQUESTS = defaultdict(deque)
_REQUESTS_LOCK = threading.Lock()


def env(name, default=""):
    return os.environ.get(name, default).strip()


def app_token_valid(header):
    expected = env("HOKSHA_APP_TOKEN")
    if not expected or not header.startswith("Bearer "):
        return False
    return hmac.compare_digest(header[7:].strip(), expected)


def rate_limited(client_ip):
    now = time.monotonic()
    with _REQUESTS_LOCK:
        q = _REQUESTS[client_ip]
        while q and now - q[0] > RATE_WINDOW_SECONDS:
            q.popleft()
        if len(q) >= RATE_LIMIT:
            return True
        q.append(now)
        return False


class ProxyHandler(BaseHTTPRequestHandler):
    server_version = "HOKSHAProxy/1.8.2"

    def log_message(self, _format, *_args):
        # Never log request headers, query strings, or secrets.
        return

    def _send_json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def _cors_headers(self):
        origin = env("HOKSHA_CORS_ORIGIN", "*")
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept")
        self.send_header("Access-Control-Max-Age", "600")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _authorized(self):
        if not app_token_valid(self.headers.get("Authorization", "")):
            self._send_json(401, {"ok": False, "error": "UNAUTHORIZED", "messageAr": "رمز وصول التطبيق غير صحيح أو غير مضبوط على الخادم."})
            return False
        return True

    def _read_json(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"ok": False, "error": "INVALID_CONTENT_LENGTH"})
            return None
        if length <= 0 or length > MAX_BODY_BYTES:
            self._send_json(413, {"ok": False, "error": "BODY_TOO_LARGE_OR_EMPTY"})
            return None
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(400, {"ok": False, "error": "INVALID_JSON"})
            return None

    def _upstream_json(self, url, timeout=15):
        req = Request(url, headers={"Accept": "application/json", "User-Agent": "HOKSHA-PRO/1.8.2"})
        with urlopen(req, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8"))

    def do_GET(self):
        if rate_limited(self.client_address[0]):
            self._send_json(429, {"ok": False, "error": "RATE_LIMITED", "messageAr": "تجاوزت حد الطلبات؛ أعد المحاولة بعد دقيقة."})
            return
        parsed = urlparse(self.path)
        if parsed.path == "/health":
            self._send_json(200, {"ok": True, "service": "hoksha-backend-proxy", "version": "1.8.2"})
            return
        if not self._authorized():
            return
        if parsed.path not in ("/api/twelvedata/price", "/api/twelvedata/time_series"):
            self._send_json(404, {"ok": False, "error": "NOT_FOUND"})
            return
        key = env("TWELVE_DATA_API_KEY")
        if not key:
            self._send_json(503, {"ok": False, "error": "TWELVE_DATA_KEY_MISSING", "messageAr": "لم يتم ضبط مفتاح Twelve Data في متغيرات الخادم."})
            return
        qs = parse_qs(parsed.query)
        symbol = (qs.get("symbol", ["XAU/USD"])[0] or "XAU/USD").strip().upper()
        if symbol not in ALLOWED_SYMBOLS:
            self._send_json(400, {"ok": False, "error": "UNSUPPORTED_SYMBOL", "messageAr": "الرمز غير مسموح به في إعدادات HOKSHA."})
            return
        params = {"symbol": symbol, "apikey": key}
        if parsed.path.endswith("time_series"):
            interval = (qs.get("interval", ["15min"])[0] or "15min").strip()
            if interval not in ALLOWED_INTERVALS:
                self._send_json(400, {"ok": False, "error": "INVALID_INTERVAL"})
                return
            try:
                outputsize = int(qs.get("outputsize", ["120"])[0])
            except ValueError:
                outputsize = 0
            if outputsize < 60 or outputsize > 500:
                self._send_json(400, {"ok": False, "error": "INVALID_OUTPUTSIZE", "messageAr": "عدد الشموع يجب أن يكون بين 60 و500."})
                return
            params.update({"interval": interval, "outputsize": str(outputsize), "timezone": "UTC"})
            upstream = "https://api.twelvedata.com/time_series?" + urlencode(params)
        else:
            upstream = "https://api.twelvedata.com/price?" + urlencode(params)
        try:
            result = self._upstream_json(upstream)
            if isinstance(result, dict) and result.get("status") == "error":
                code = int(result.get("code") or 502)
                self._send_json(429 if code == 429 else 502, {"ok": False, "error": "TWELVE_DATA_ERROR", "code": code, "messageAr": "رفض مزود الأسعار الطلب أو تعذر جلب البيانات."})
                return
            self._send_json(200, result)
        except HTTPError as exc:
            self._send_json(429 if exc.code == 429 else 502, {"ok": False, "error": "TWELVE_DATA_HTTP_ERROR", "messageAr": "تعذر جلب بيانات الأسعار من المزود."})
        except (URLError, TimeoutError, json.JSONDecodeError):
            self._send_json(502, {"ok": False, "error": "TWELVE_DATA_NETWORK_ERROR", "messageAr": "انقطع الاتصال بمصدر الأسعار."})

    def do_POST(self):
        if rate_limited(self.client_address[0]):
            self._send_json(429, {"ok": False, "error": "RATE_LIMITED"})
            return
        if not self._authorized():
            return
        parsed = urlparse(self.path)
        if parsed.path != "/api/openai/analyze":
            self._send_json(404, {"ok": False, "error": "NOT_FOUND"})
            return
        key = env("OPENAI_API_KEY")
        if not key:
            self._send_json(503, {"ok": False, "error": "OPENAI_KEY_MISSING", "messageAr": "لم يتم ضبط مفتاح OpenAI في متغيرات الخادم."})
            return
        body = self._read_json()
        if body is None:
            return
        prompt = str(body.get("prompt", "")).strip() if isinstance(body, dict) else ""
        if not prompt or len(prompt) > 12000:
            self._send_json(400, {"ok": False, "error": "INVALID_PROMPT"})
            return
        request_body = json.dumps({"model": env("OPENAI_MODEL", "gpt-4.1-mini"), "input": prompt}).encode("utf-8")
        req = Request("https://api.openai.com/v1/responses", data=request_body, headers={
            "Authorization": "Bearer " + key, "Content-Type": "application/json", "Accept": "application/json"
        }, method="POST")
        try:
            with urlopen(req, timeout=25) as response:
                result = json.loads(response.read().decode("utf-8"))
            self._send_json(200, {"ok": True, "data": result})
        except HTTPError as exc:
            self._send_json(502, {"ok": False, "error": "OPENAI_UPSTREAM_ERROR", "upstreamStatus": exc.code})
        except (URLError, TimeoutError, json.JSONDecodeError):
            self._send_json(502, {"ok": False, "error": "OPENAI_NETWORK_ERROR"})


def main():
    host = env("HOKSHA_PROXY_HOST", "127.0.0.1")
    port = int(env("HOKSHA_PROXY_PORT", "8787"))
    if not env("HOKSHA_APP_TOKEN"):
        raise SystemExit("Refusing to start: configure HOKSHA_APP_TOKEN as a server environment variable.")
    server = ThreadingHTTPServer((host, port), ProxyHandler)
    print("HOKSHA backend proxy 1.8.2 started; keep it behind HTTPS.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
