const state=document.querySelector('#offlineState')
let cacheError=false,loaded=false,cached=false,serial=0,fatal
const pending=new Map(),queue=[]
function render(){
 state.textContent=fatal||(!loaded?'正在加载离线卡库…':cacheError?'缓存失败，请联网刷新':cached?'离线可用 · 数据保存在本机':'卡库就绪 · 正在缓存…')
}
if('serviceWorker' in navigator){
 navigator.serviceWorker.register('./sw.js').then(async reg=>{
  const watch=()=>reg.installing?.addEventListener('statechange',e=>{if(e.target.state==='redundant'&&!reg.active){cacheError=true;render()}})
  watch();reg.addEventListener('updatefound',watch)
  await navigator.serviceWorker.ready
  cached=true;render()
  function update(){if(reg.waiting)state.textContent='新版已下载，关闭所有窗口后重新打开'}
  update()
  reg.addEventListener('updatefound',()=>reg.installing?.addEventListener('statechange',update))
 }).catch(()=>{cacheError=true;render()})
}else fatal='请使用 HTTPS 或 localhost'
const worker=new Worker(new URL('./server.js',import.meta.url),{type:'module'})
worker.onerror=e=>{
 fatal=e.message||'卡库初始化失败，请刷新重试'
 render()
 for(const p of pending.values())p.reject(Error(fatal))
 pending.clear()
}
worker.onmessage=({data})=>{
 if(data.fatal){worker.onerror({message:data.fatal});return}
 if(data.ready){loaded=true;render();for(const msg of queue.splice(0))if(pending.has(msg.id))worker.postMessage(msg);return}
 const p=pending.get(data.id)
 if(!p)return
 pending.delete(data.id)
 if(data.error)p.reject(Error(data.error))
 else p.resolve(data.result)
}
export function api(path,input,signal){
 return new Promise((resolve,reject)=>{
  if(fatal)return reject(Error(fatal))
  const id=++serial
  const abort=()=>{pending.delete(id);reject(new DOMException('取消','AbortError'))}
  if(signal?.aborted)return abort()
  signal?.addEventListener('abort',abort,{once:true})
  pending.set(id,{resolve,reject})
  const msg={id,path,input:input===undefined?undefined:JSON.parse(JSON.stringify(input))};if(loaded)worker.postMessage(msg);else queue.push(msg)
 })
}
document.querySelector('#backupPwa').onclick=async()=>{
 try{
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(await api('backup'))],{type:'application/json'}))
  a.download='Clac-'+Date.now()+'.json';a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
 }catch(e){alert(e.message)}
}
const file=document.querySelector('#filePwa')
document.querySelector('#restorePwa').onclick=()=>file.click()
file.onchange=async()=>{
 try{
  const f=file.files[0];file.value=''
  if(!f||!confirm('将覆盖本机所有卡组和效果。请先导出备份，仅恢复自己的文件。继续吗？'))return
  await api('restore',JSON.parse(await f.text()))
  location.reload()
 }catch(e){alert(e.message)}
}




