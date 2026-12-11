/** Cross-tab once-per-account receipts. No message text, name or phone is persisted. */
export async function oncePerNotification(namespace:string,userId:string,id:string,effect:()=>void|Promise<unknown>){
  const key=`yht-${namespace}-receipts:${userId}`
  if(navigator.locks)return navigator.locks.request(key,async()=>{
    try{
      let stored:unknown=[]
      try{stored=JSON.parse(localStorage.getItem(key)||'[]')}catch{/* Ignore a malformed older receipt list. */}
      const seen=Array.isArray(stored)?stored.filter((item):item is string=>typeof item==='string'):[]
      if(seen.includes(id))return
      // Reserve before async effects; a second tab cannot win while speech is pending.
      localStorage.setItem(key,JSON.stringify([...seen.slice(-199),id]))
      await effect()
    }catch{/* Storage/browser permission changes must never break inbox polling. */}
  })
  // Atomic read/write transaction is the fallback, not a racy localStorage check/set.
  let db:IDBDatabase|undefined
  try{
    db=await new Promise<IDBDatabase>((resolve,reject)=>{
      const request=indexedDB.open('yht-notification-receipts',1)
      request.onupgradeneeded=()=>request.result.createObjectStore('receipts',{keyPath:'key'})
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)
    })
    const claimed=await new Promise<boolean>((resolve,reject)=>{
      const tx=db!.transaction('receipts','readwrite'),store=tx.objectStore('receipts'),receipt=`${key}:${id}`,request=store.get(receipt)
      let added=false
      request.onsuccess=()=>{if(!request.result){store.put({key:receipt,createdAt:Date.now()});added=true}}
      const cursor=store.openCursor();cursor.onsuccess=()=>{const item=cursor.result;if(item){if(item.value.createdAt<Date.now()-7*86400000)item.delete();item.continue()}}
      tx.oncomplete=()=>resolve(added);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)
    })
    if(claimed)await effect()
  }catch{/* If durable coordination is unavailable, keep the inbox instead of duplicate audio. */}
  finally{db?.close()}
}
