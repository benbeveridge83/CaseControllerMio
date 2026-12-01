// Cross-tab messages are invalidation hints. Supabase verifies the versions
// behind the refresh notice. Other devices are detected on focus or polling.
export function createMioCloudSync({store,win=window,Channel=globalThis.BroadcastChannel,channelName='mio-cloud-saved-v320',debounceMs=1000}){
  let running=false,rerun=false,closed=false,timer
  const channel=typeof Channel==='function'?new Channel(channelName):null
  channel?.unref?.()
  async function check(){
    if(closed||store.status().phase!=='ready'||win.document.hidden)return
    if(running){rerun=true;return}
    running=true
    try{
      await store.checkRemoteChanges()
    }catch{/* Offline and read failures leave the current workspace available. */}
    finally{
      running=false
      if(rerun&&!closed){rerun=false;schedule()}
    }
  }
  function schedule(){
    clearTimeout(timer)
    timer=setTimeout(()=>void check(),debounceMs)
    timer.unref?.()
  }
  win.addEventListener('focus',schedule);win.addEventListener('online',schedule)
  win.document.addEventListener('visibilitychange',schedule)
  if(channel)channel.onmessage=({data})=>{
    if(data?.type==='saved'&&data.owner===store.status().owner)schedule()
  }
  const unsubscribe=store.subscribeSaved(({owner})=>{try{channel?.postMessage({type:'saved',owner})}catch{}})
  const poll=setInterval(schedule,60000);poll.unref?.()
  return{check,close(){
    closed=true;clearTimeout(timer);clearInterval(poll);unsubscribe();channel?.close()
    win.removeEventListener('focus',schedule);win.removeEventListener('online',schedule)
    win.document.removeEventListener('visibilitychange',schedule)
  }}
}
