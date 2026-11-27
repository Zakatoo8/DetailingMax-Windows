import { useEffect,useState } from 'react'
import { preferences,type BackupStatus } from '../../db/preferences'

export function useBackupStatus(){
  const [status,setStatus]=useState<BackupStatus|null>(null)
  useEffect(()=>{
    let alive=true
    const refresh=()=>void preferences.backupStatus().then(result=>{if(alive&&result)setStatus(result)},()=>{})
    refresh()
    const timer=setInterval(refresh,2000)
    return()=>{alive=false;clearInterval(timer)}
  },[])
  return status
}
