"""Vercel ASGI entrypoint for the HOKSHA API. Configure secrets in Vercel Environment Variables."""
import hmac
import os
import time
from collections import defaultdict, deque
from threading import Lock
from typing import Optional

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

APP_VERSION = "1.8.2"
ALLOWED_SYMBOLS = {"XAU/USD", "EUR/USD", "GBP/USD", "USD/JPY", "SPX", "AAPL"}
ALLOWED_INTERVALS = {"1min", "5min", "15min", "30min", "1h", "4h", "1day"}
RATE_LIMIT = 60
RATE_WINDOW = 60.0
_requests = defaultdict(deque)
_requests_lock = Lock()
app = FastAPI(title="HOKSHA Secure Backend", version=APP_VERSION)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept"],
    max_age=600,
)


def _limited(client_ip: str) -> bool:
    now = time.monotonic()
    with _requests_lock:
        q = _requests[client_ip]
        while q and now - q[0] > RATE_WINDOW:
            q.popleft()
        if len(q) >= RATE_LIMIT:
            return True
        q.append(now)
    return False


async def protect(request: Request, authorization: Optional[str] = Header(default=None)):
    if _limited(request.client.host if request.client else "unknown"):
        raise HTTPException(status_code=429, detail="تم تجاوز حد الطلبات. أعد المحاولة بعد دقيقة.")
    expected = os.environ.get("HOKSHA_APP_TOKEN", "").strip()
    if not expected or not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="رمز وصول التطبيق غير مضبوط أو مفقود.")
    if not hmac.compare_digest(authorization[7:].strip(), expected):
        raise HTTPException(status_code=401, detail="رمز وصول التطبيق غير صحيح.")


@app.get("/health")
async def health():
    return {"ok": True, "service": "hoksha-backend-proxy", "version": APP_VERSION}


@app.get("/api/twelvedata/price", dependencies=[Depends(protect)])
async def get_price(symbol: str = "XAU/USD"):
    symbol = symbol.strip().upper()
    if symbol not in ALLOWED_SYMBOLS:
        raise HTTPException(status_code=400, detail="الرمز غير مسموح به في HOKSHA.")
    key = os.environ.get("TWELVE_DATA_API_KEY", "").strip()
    if not key:
        raise HTTPException(status_code=503, detail="لم يتم ضبط TWELVE_DATA_API_KEY على الخادم.")
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.get("https://api.twelvedata.com/price", params={"symbol": symbol, "apikey": key})
            response.raise_for_status()
            payload = response.json()
    except (httpx.HTTPError, ValueError):
        raise HTTPException(status_code=502, detail="تعذر جلب السعر من Twelve Data.")
    if isinstance(payload, dict) and payload.get("status") == "error":
        raise HTTPException(status_code=502, detail="رفض Twelve Data طلب السعر أو لم تتوفر الحصة.")
    return payload


@app.get("/api/twelvedata/time_series", dependencies=[Depends(protect)])
async def get_time_series(symbol: str = "XAU/USD", interval: str = "15min", outputsize: int = 120):
    symbol = symbol.strip().upper()
    if symbol not in ALLOWED_SYMBOLS:
        raise HTTPException(status_code=400, detail="الرمز غير مسموح به في HOKSHA.")
    if interval not in ALLOWED_INTERVALS:
        raise HTTPException(status_code=400, detail="الإطار الزمني غير مسموح به.")
    if outputsize < 60 or outputsize > 500:
        raise HTTPException(status_code=400, detail="عدد الشموع يجب أن يكون بين 60 و500.")
    key = os.environ.get("TWELVE_DATA_API_KEY", "").strip()
    if not key:
        raise HTTPException(status_code=503, detail="لم يتم ضبط TWELVE_DATA_API_KEY على الخادم.")
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.get("https://api.twelvedata.com/time_series", params={
                "symbol": symbol, "apikey": key, "interval": interval, "outputsize": outputsize, "timezone": "UTC"
            })
            response.raise_for_status()
            payload = response.json()
    except (httpx.HTTPError, ValueError):
        raise HTTPException(status_code=502, detail="تعذر جلب الشموع من Twelve Data.")
    if isinstance(payload, dict) and payload.get("status") == "error":
        raise HTTPException(status_code=502, detail="رفض Twelve Data طلب الشموع أو لم تتوفر الحصة.")
    return payload


class AnalyzeRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=12000)


@app.post("/api/openai/analyze", dependencies=[Depends(protect)])
async def analyze(request: AnalyzeRequest):
    key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not key:
        raise HTTPException(status_code=503, detail="لم يتم ضبط OPENAI_API_KEY على الخادم.")
    model = os.environ.get("OPENAI_MODEL", "gpt-4.1-mini").strip()
    try:
        async with httpx.AsyncClient(timeout=25) as client:
            response = await client.post(
                "https://api.openai.com/v1/responses",
                headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"},
                json={"model": model, "input": request.prompt},
            )
            response.raise_for_status()
            payload = response.json()
    except httpx.HTTPStatusError as exc:
        raise HTTPException(status_code=502, detail="تعذر إتمام طلب التحليل إلى OpenAI.") from exc
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail="تعذر الاتصال بخدمة OpenAI.") from exc
    return {"ok": True, "data": payload}
