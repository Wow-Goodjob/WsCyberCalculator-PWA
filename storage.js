import init from './sql-wasm.js'
const SQL=await init({locateFile:f=>new URL(f,import.meta.url).href})
export const connection=await new Promise((ok,no)=>{
 const r=indexedDB.open('clac:'+new URL('.',import.meta.url).pathname,1)
 r.onupgradeneeded=()=>r.result.createObjectStore('data')
 r.onsuccess=()=>ok(r.result)
 r.onerror=()=>no(r.error)
})
let rev=0
function disk(bytes){
 return new Promise((ok,no)=>{
  const tx=connection.transaction('data',bytes?'readwrite':'readonly'),store=tx.objectStore('data')
  const r=store.get('current')
  r.onsuccess=()=>{
   const n=r.result?.rev||0
   if(!bytes)rev=n
   else if(n!==rev)tx.abort()
   else store.put({rev:n+1,bytes},'current')
  }
  tx.oncomplete=()=>{if(bytes)rev++;ok(r.result?.bytes)}
  tx.onabort=()=>no(tx.error||Error('其他窗口已更改数据，请刷新'))
 })
}
const raw=new SQL.Database(await disk())
raw.run('PRAGMA foreign_keys=ON')
export function isDeepStrictEqual(a,b){
 if(Object.is(a,b))return true
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false
 return Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Object.hasOwn(b,k)&&isDeepStrictEqual(a[k],b[k]))
}
export const db={
 exec:sql=>raw.exec(sql),
 prepare(sql){
  function query(args,first){
   const st=raw.prepare(sql),rows=[]
   try{
    st.bind(args)
    while(st.step()){rows.push(st.getAsObject());if(first)break}
    return first?rows[0]:rows
   }finally{st.free()}
  }
  return {get:(...args)=>query(args,true),all:(...args)=>query(args,false),
   run(...args){raw.run(sql,args);return {changes:raw.getRowsModified(),lastInsertRowid:raw.exec('SELECT last_insert_rowid()')[0].values[0][0]}}}
 }
}
const tables=['cards','card_versions','cx_cards','cx_versions','decks','deck_cards']
function backup(){
 return {format:'clac-1',...Object.fromEntries(tables.map(t=>[t,db.prepare('SELECT * FROM '+t).all()]))}
}
function restore(data){
 if(data?.format!=='clac-1')throw Error('备份格式不正确')
 raw.run('BEGIN')
 try{
  for(const t of [...tables].reverse())raw.run('DELETE FROM '+t)
  for(const t of tables){
   const keys=db.prepare('PRAGMA table_info('+t+')').all().map(c=>c.name)
   if(!Array.isArray(data[t]))throw Error('备份不完整')
   for(const row of data[t]){
    if(Object.keys(row).length!==keys.length||keys.some(k=>!Object.hasOwn(row,k)))throw Error('备份字段不匹配')
    raw.run('INSERT INTO '+t+' VALUES ('+keys.map(()=>'?')+')',keys.map(k=>row[k]))
   }
  }
  raw.run('COMMIT')
 }catch(e){raw.run('ROLLBACK');throw e}
}
export function start(route){
 let queue=Promise.resolve(),failed=false
 self.onmessage=({data:{id,path,input}})=>{
  queue=queue.then(async()=>{
   try{
    if(failed)throw Error('存储异常，请刷新页面')

    const changes=()=>raw.exec('SELECT total_changes()')[0].values[0][0]
    const n=changes()
    const result=path==='backup'?backup():path==='restore'?restore(input):await route(path,input)
    if(n!==changes()||path==='restore'){
     try{await disk(raw.export());raw.run('PRAGMA foreign_keys=ON')}
     catch(e){failed=true;throw e}
    }
    postMessage({id,result})
   }catch(e){postMessage({id,error:e.message})}
  })
 }
 postMessage({ready:true})
}

