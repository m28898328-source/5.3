# ملفات نموذج المحاذاة (parseh-aligner-ar)

هذا المجلد **خارج `www/`** عمدًا: مجلد `www` هو ما يُضمَّن في APK، والنموذج حجمه 356 MB ولا يجوز تضمينه.

ضع الملفات الثلاثة هنا كما هي، ثم شغّل:

    node tools/verify-model-folder.cjs model-import/parseh-aligner-ar

الملفات المطلوبة (الحجم والتجزئة SHA-256 في `www/js/parseh-aligner-ar.manifest.json`):

| الملف | الحجم (بايت) | SHA-256 |
|---|---|---|
| model.int8.onnx | 356303343 | b9829586625dca46c28eaf6654c7e4d6956738eb3b128c77fcb3ef9df31e5b75 |
| vocab.json | 507 | 96a92ff9bd106f825c878f502fe341f9f0488ace92d3c76dc40a6b30296efedd |
| preprocessor_config.json | 158 | c403ce09975b90dff0dd8302c42d422e9de1f166cd7772df23490069893cb0cf |

- الأداة ترفض أي ملف حجمه أو تجزئته مختلفة.
- الترخيص Apache-2.0: احتفظ بملفات LICENSE و NOTICE من المصدر بجوار الملفات.
- على الهاتف: يمكن استيراد الملف من الجهاز عبر خيار الاستيراد (يُتحقَّق منه بنفس التجزئة) أو تنزيله تلقائيًا عند أول تشغيل.
