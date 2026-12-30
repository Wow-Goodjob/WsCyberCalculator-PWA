const version="57d1ac667f4f4a3c",files=["./sql-wasm.js","./sql-wasm.wasm","./sql-LICENSE","./pinyin-LICENSE","./esm/index.mjs","./esm/common/constant.mjs","./esm/common/utils.mjs","./esm/data/dict1.mjs","./esm/data/dict2.mjs","./esm/data/dict3.mjs","./esm/data/dict4.mjs","./esm/data/dict5.mjs","./esm/data/patterns.mjs","./esm/data/special.mjs","./esm/data/surname.mjs","./esm/common/segmentit/index.mjs","./esm/common/segmentit/max-probability.mjs","./esm/common/segmentit/min-tokenization.mjs","./esm/common/segmentit/reverse-max-match.mjs","./esm/core/convert/index.mjs","./esm/core/custom/index.mjs","./esm/core/custom/state.mjs","./esm/core/dict/index.mjs","./esm/core/html/index.mjs","./esm/core/match/index.mjs","./esm/core/pinyin/all.mjs","./esm/core/pinyin/handle.mjs","./esm/core/pinyin/index.mjs","./esm/core/pinyin/middlewares.mjs","./esm/core/polyphonic/index.mjs","./esm/core/segment/index.mjs","./esm/core/segment/middlewares.mjs","./esm/core/traditional/index.mjs","./pinyin.js","./cards.gz","./manifest.webmanifest","./192.png","./512.png","./storage.js","./client.js","./boot.js","./identity.js","./battle.js","./main-effects.js","./selection.js","./actions.js","./zones.js","./public-cards.js","./reveal.js","./stages.js","./events.js","./engine.js","./rides.js","./recognition.js","./markers.js","./search.js","./online.js","./card-versions.js","./decks.js","./migration.js","./llm.js","./planner.js","./server.js","./index.html"];
const prefix='clac:'+self.registration.scope+':',key=prefix+version
self.oninstall=e=>e.waitUntil(caches.open(key).then(c=>c.addAll(files.map(p=>new Request(p,{cache:'reload'})))))
self.onactivate=e=>e.waitUntil((async()=>{
 for(const k of await caches.keys())if(k.startsWith(prefix)&&k!==key)await caches.delete(k)
 await clients.claim()
})())
self.onfetch=e=>{
 const url=new URL(e.request.url)
 if(e.request.method!=='GET'||!url.href.startsWith(self.registration.scope))return
 e.respondWith((async()=>{
  const c=await caches.open(key)
  return await c.match(url.pathname.endsWith('/')?'./index.html':e.request,{ignoreSearch:true})||fetch(e.request)
 })())
}
