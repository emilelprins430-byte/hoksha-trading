#!/usr/bin/env python3
"""
HOKSHA PRO v2 — Reference Secure Backend Proxy (v1.8.1, Python stdlib).

Reads secrets ONLY from environment variables:
  - TWELVE_DATA_API_KEY
  - OPENAI_API_KEY

Never logs API keys. Never bundles secrets into APK/ZIP.
"""
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlparse
from urllib.request import Request, urlopen


def get_env_key(name: str) -> str:
    return os.environ.get(name, "").strip()


class ProxyHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:
        return

    def _send_json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)

        if parsed.path == "/health":
            self._send_json(200, {
                "ok": True,
                "service": "hoksha-backend-proxy",
                "version": "1.8.1",
                "twelve_data_key_configured": bool(get_env_key("TWELVE_DATA_API_KEY")),
                "openai_key_configured": bool(get_env_key("OPENAI_API_KEY")),
            })
            return

        if parsed.path in ("/api/twelvedata/price", "/api/twelvedata/time_series"):
            api_key = get_env_key("TWELVE_DATA_API_KEY")
            if not api_key:
                self._send_json(503, {
                    "status": "error",
                    "code": 503,
                    "message": "TWELVE_DATA_API_KEY غير مضبوط في متغيرات البيئة على الخادم",
                })
                return

            symbol = (qs.get("symbol", ["XAU/USD"])[0] or "XAU/USD").strip()
            params = {"symbol": symbol, "apikey": api_key}
            if parsed.path.endswith("/time_series"):
                params["interval"] = (qs.get("interval", ["15min"])[0] or "15min").strip()
                params["outputsize"] = (qs.get("outputsize", ["120"])[0] or "120").strip()
                upstream = "https://api.twelvedata.com/time_series?" + urlencode(params)
            else:
                upstream = "https://api.twelvedata.com/price?" + urlencode(params)

            try:
                req = Request(upstream, headers={"Accept": "application/json"})
                with urlopen(req, timeout=15) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                self._send_json(200, data)
            except HTTPError as exc:
                self._send_json(exc.code, {"status": "error", "code": exc.code, "message": "تعذر جلب البيانات من Twelve Data"})
            except (URLError, TimeoutError):
                self._send_json(502, {"status": "error", "code": 502, "message": "انقطع الاتصال بمصدر الأسعار Twelve Data"})
            return

        self._send_json(404, {"ok": False, "error": "NOT_FOUND"})

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path != "/api/openai/analyze":
            self._send_json(404, {"ok": False, "error": "NOT_FOUND"})
            return

        api_key = get_env_key("OPENAI_API_KEY")
        if not api_key:
            self._send_json(503, {
                "ok": False,
                "error": "OPENAI_KEY_MISSING",
                "message": "OPENAI_API_KEY غير مضبوط في متغيرات البيئة على الخادم",
            })
            return

        length = int(self.headers.get("Content-Length", "0") or "0")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            body = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(400, {"ok": False, "error": "INVALID_JSON"})
            return

        prompt = str(body.get("prompt", "")).strip()
        if not prompt:
            self._send_json(400, {"ok": False, "error": "EMPTY_PROMPT"})
            return

        upstream_body = json.dumps({
            "model": "gpt-4.1-mini",
            "input": prompt,
        }).encode("utf-8")
        try:
            req = Request(
                "https://api.openai.com/v1/responses",
                data=upstream_body,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                method="POST",
            )
            with urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            self._send_json(200, {"ok": True, "data": data})
        except HTTPError as exc:
            self._send_json(exc.code, {"ok": False, "error": f"OPENAI_HTTP_{exc.code}"})
        except (URLError, TimeoutError):
            self._send_json(502, {"ok": False, "error": "OPENAI_NETWORK_ERROR"})


def main() -> int:
    host = os.environ.get("HOKSHA_PROXY_HOST", "127.0.0.1")
    port = int(os.environ.get("HOKSHA_PROXY_PORT", "8787"))
    server = HTTPServer((host, port), ProxyHandler)
    print(f"HOKSHA Secure Backend Proxy v1.8.1 listening on http://{host}:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
