# HOKSHA Backend on Vercel

This directory now has two entrypoints:

- `vercel_app.py`: FastAPI ASGI app used by Vercel through the root `pyproject.toml` entrypoint.
- `server.py`: standalone threaded HTTP service for a private VPS/container deployment. Put it behind HTTPS; do not expose it directly to the public internet.

## Vercel Environment Variables

Set these in the Vercel Project Settings for the intended environment:

- `HOKSHA_APP_TOKEN`: long random application-access token. This is not a Twelve Data or OpenAI key.
- `TWELVE_DATA_API_KEY`: Twelve Data key.
- `OPENAI_API_KEY`: OpenAI key.
- `OPENAI_MODEL`: optional; defaults to `gpt-4.1-mini`.

Never commit these values to GitHub or include them in the APK. The app's settings screen accepts only `HOKSHA_APP_TOKEN`; provider keys remain on the server.

## Routes

- `GET /health` — public health check, does not reveal configured secrets.
- `GET /api/twelvedata/price?symbol=XAU/USD` — authenticated.
- `GET /api/twelvedata/time_series?symbol=XAU/USD&interval=15min&outputsize=120` — authenticated.
- `POST /api/openai/analyze` — authenticated JSON body `{"prompt":"..."}`.

CORS allows the Android WebView origin and sends no credentials/cookies. Every protected request requires a Bearer application token. The in-memory rate limiter is per function instance; for production-wide quotas use a shared rate-limit store such as Redis or an API gateway.
