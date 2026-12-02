import { invoke as nativeInvoke, isTauri } from '@tauri-apps/api/core'

interface Activity {
  event:string
  command?:string
  durationMs?:number
  success?:boolean
  count?:number
  id?:number
}

function write(activity:Activity) {
  if (isTauri()) void nativeInvoke('track_diagnostic',{activity}).catch(()=>{})
}

export function track(event:string) { write({event}) }

let activeRequests = 0

export function hasActiveRequests() { return activeRequests !== 0 }

export async function invoke<T>(command:string,args?:Record<string,unknown>):Promise<T> {
  const start=performance.now()
  activeRequests++
  try {
    const result=await nativeInvoke<T>(command,args)
    const count=Array.isArray(result)?result.length:undefined
    const id=command==='create_order'&&typeof result==='number'?result:undefined
    write({event:'tauri_call',command,durationMs:Math.round(performance.now()-start),success:true,count,id})
    return result
  } catch(error) {
    write({event:'tauri_call',command,durationMs:Math.round(performance.now()-start),success:false})
    throw error
  } finally {
    activeRequests--
  }
}
