تشغيل سيرفر تجديد جلسة جوجل الدائم (مرة واحدة، مجاني 100%، على Cloudflare Workers):

الهدف:
يخلي تسجيل الدخول بجوجل في تطبيق منجز شغّال دايمًا في الخلفية من غير ما يطلب منك تسجيل دخول أو تجديد تاني (على كروم وسفاري وiOS PWA والمتصفح الخفي).
السيرفر ده مش محتاج قاعدة بيانات ولا كريدت كارد: بيشفّر الـ refresh_token بـ AES-256-GCM جوه الخادم، والـ CLIENT_SECRET عمره ما بيوصل للمتصفح.

الخطوات (من المتصفح، من غير أي برامج — 3 دقايق):

1) هات الـ Client Secret من Google Cloud:
   - افتح console.cloud.google.com > اختار مشروع منجز.
   - APIs & Services > Credentials > اضغط على الـ OAuth Client ID بتاعك.
   - انسخ الـ Client secret (حافظ عليه سرّي، متبعتهوش لحد ومتحطّوش في GitHub).
   - مهم جدًا: من OAuth consent screen تأكد إن التطبيق على وضع "In production" (مش Testing)، عشان في وضع Testing جوجل بيلغي الـ refresh_token بعد 7 أيام.

2) اعمل Worker مجاني على Cloudflare:
   - افتح dash.cloudflare.com واعمل حساب مجاني (أو سجّل دخول).
   - من القائمة: Workers & Pages > Create > Create Worker.
   - سمّيه مثلاً: munjiz-auth واضغط Deploy.
   - اضغط Edit code، امسح الكود الموجود، والصق محتوى ملف auth-worker/worker.js كله، ثم اضغط Deploy.

3) ضيف المتغيرات السرية (Settings > Variables and Secrets):
   ضيف الـ 4 دول بالضبط (اضغط Encrypt على الأسرار):
   - GOOGLE_CLIENT_ID     = 964928538300-mec6ejjrt70si1tbpjr2i9r9fs9p9e99.apps.googleusercontent.com
   - GOOGLE_CLIENT_SECRET = الـ Client Secret اللي نسخته في خطوة 1
   - TOKEN_KEY            = أي جملة عشوائية طويلة (32 حرف أو أكتر) للتشفير
   - ALLOWED_ORIGINS      = رابط موقعك من غير / في الآخر
                            (مثال: https://medicalstruden100aas.github.io)
                            ولو عندك أكتر من رابط افصل بينهم بفاصلة ,

4) اربطه بالموقع:
   - انسخ رابط الـ Worker بتاعك (مثال: https://munjiz-auth.اسمك.workers.dev).
   - افتح ملف index.html ودوّر على السطر:
     var AUTH_API="";
   - حط الرابط بين العلامتين:
     var AUTH_API="https://munjiz-auth.اسمك.workers.dev";
   - وارفع التحديث (أو ابعتلي الرابط وأنا أحطه وأعمل push فورًا).

ملاحظات أمان:
- متشاركش GOOGLE_CLIENT_SECRET ولا TOKEN_KEY مع أي حد ومتحطّهمش في ملفات GitHub أبدًا.
- لو السيرفر لسه مش مربوط (AUTH_API فاضي)، الموقع بيشتغل عادي بالوضع القديم من غير أي عطل.
- تقدر تتأكد إن السيرفر شغّال بفتح: رابط_السيرفر/health (لازم يرجّع {"ok":true,"configured":true}).
