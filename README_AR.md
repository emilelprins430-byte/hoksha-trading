# HOKSHA PRO v2 — الإصدار 1.8.0 (المصدر المدمج)

مشروع تطبيق Android مالي عربي `RTL` مدمج انطلاقاً من الملفين المرفقين:
- **`HOKSHA-v1_7_1-pro-ui.apk`**: مرجع البنية البرمجية (`com.hoksha.aitrader` / `com.hoksha.aitrader.mobile.debug`، AGP `8.7.3`، جسر `HokshaNative`).
- **`HOKSHA_PRO_v2.apk`**: مرجع الهوية والتصميم المالي الداكن (`#0a0e17`، الذهبي `#f0b90b`، الأخضر `#0ecb81`، الأحمر `#f6465d`).

> **ملاحظة شفافة:** ملف المصدر الأصلي `HOKSHA_AI_TRADER_v1_7_1_ANDROID_BUILD_READY(1).zip` لم يُرفق في المحادثة، لذا تم إعادة بناء مشروع Kotlin/Gradle نظيف ومتكامل يطابق الحزمة والبنية المستخلصة من الـ APKين المرفقين دون اختراع مفاتيح أو ملفات وهمية.

## الوضع الافتراضي والأمان
- الوضع الافتراضي والمقفل: **`SIGNALS ONLY + PAPER TRADING`**
- التداول الحقيقي معطّل نهائياً في الواجهة وJavaScript وKotlin وموصل MT5.
- موصل `mt5_connector/hoksha_mt5_demo_bridge.py` معزول ومقفل على **`DEMO ONLY`**.
- **لا توجد مفاتيح API داخل APK أو ZIP أو `localStorage` ولا تُطبع في السجلات.**
- **تنبيه مهم:** لا يوجد Backend فعلي منشور افتراضياً مع الحزمة؛ لحماية مفاتيح Twelve Data وOpenAI على الخادم يجب تشغيل `backend_proxy/server.py` خلف HTTPS.

## محتويات المشروع
- `app/src/main/java/com/hoksha/aitrader/`: كود Kotlin (`MainActivity.kt`, `BridgeRequestFactory.kt`).
- `app/src/main/assets/`: الواجهة العربية `RTL` المتجاوبة للهواتف والأجهزة اللوحية ومحركات JS المستقلة:
  - `js/market_registry.js`: دعم `XAU/USD` أولاً مع قابلية التوسع للفوركس والمؤشرات والأسهم.
  - `js/analysis_engine.js`: `EMA 20/50`, `RSI 14`, `MACD`, `ATR`, `ADX`, `Bollinger Bands`, نماذج الشموع, `BOS/CHOCH`, `FVG`, `Liquidity Sweep`, تحليل `5m/15m/1h/4h`.
  - `js/risk_manager.js`: حاسبة حجم الصفقة بدون قيمة Pip ثابتة وبدون افتراض رافعة أو هامش.
  - `js/paper_trading.js`: محاكاة التداول التجريبي وحد الخسارة اليومي وقفل الأوامر الحقيقية.
  - `js/data_provider.js`: تكامل Twelve Data عبر Backend Proxy مع معالجة HTTP 429 والبيانات المتأخرة.
  - `js/news_module.js`: مصادر Federal Reserve وBLS وBEA وTreasury والأخبار الجيوسياسية مع فصل الخبر المؤكد عن التفسير التحليلي.
- `backend_proxy/server.py`: خادم وسيط مرجعي آمن (Python stdlib) يقرأ المفاتيح من متغيرات البيئة فقط.
- `mt5_connector/hoksha_mt5_demo_bridge.py`: موصل MT5 المعزول لوضع `DEMO ONLY`.
- `tests/`: اختبارات JavaScript وPython وتدقيق البنية والأمان.
- `.github/workflows/android-debug.yml`: سير عمل جاهز لبناء `HOKSHA_PRO_v2_v1_8_0_DEBUG.apk` عبر GitHub Actions.

## التشغيل والاختبار
```bash
# اختبارات JavaScript
node tests/run_js_tests.js

# اختبارات Python وأمان MT5
python3 tests/run_py_tests.py

# تدقيق البنية والأمان
python3 tests/audit_project.py
```

## تشغيل الخادم الوسيط (اختياري لجلب أسعار Twelve Data بأمان)
```bash
export TWELVE_DATA_API_KEY="YOUR_KEY"
export OPENAI_API_KEY="YOUR_KEY"
python3 backend_proxy/server.py
```

## بناء ملف Debug APK
1. **عبر Android Studio**: افتح المجلد الجذري للمشروع، انتظر مزامنة Gradle، ثم اختر `Build > Build APK(s)`.
2. **عبر سطر الأوامر (مع توفر Android SDK وGradle 8.9)**:
   ```bash
   gradle wrapper
   ./gradlew :app:assembleDebug
   ```
3. **عبر GitHub Actions**: ارفع المشروع إلى مستودع GitHub وشغّل سير العمل `Build Android Debug APK`.
