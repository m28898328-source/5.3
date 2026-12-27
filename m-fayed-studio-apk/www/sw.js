const C="mfs-v31",F=["index.html","manifest.webmanifest","icon-192.png","icon-512.png","danielbd.ttf","fonts/zain-arabic-200-normal.woff2","fonts/zain-arabic-300-normal.woff2","fonts/zain-arabic-400-normal.woff2","fonts/zain-arabic-700-normal.woff2","fonts/zain-arabic-800-normal.woff2","fonts/zain-arabic-900-normal.woff2","quran/quran-uthmani.json","quran/quran-simple.json"];
self.addEventListener("install",e=>e.waitUntil(caches.open(C).then(c=>Promise.all(F.map(f=>c.add(f).catch(()=>0))))));
self.addEventListener("fetch",e=>e.respondWith(fetch(e.request).catch(()=>caches.match(e.request))));
