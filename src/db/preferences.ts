import { invoke } from '../lib/track'

export type SearchHit={kind:'client'|'order'|'stock'|'special'|'service';id:number;name:string;detail:string}
export interface BackupStatus {
  enabled:boolean;minutes:number;directory:string;actualDirectory:string;available:boolean;last:string|null;error:boolean
}
export const preferences={
  backupStatus:()=>invoke<BackupStatus|null>('backup_status'),
  configureBackups:(draft:{enabled:boolean;minutes:number;directory:string})=>invoke<void>('configure_backups',{draft}),
  backupNow:()=>invoke<void>('backup_now'),
  openAppFolder:(location:'data'|'backup')=>invoke<void>('open_app_folder',{location}),
  info:()=>invoke<{version:string;path:string}>('get_app_info'),
  backup:(path:string)=>invoke<void>('create_backup',{path}),
  checkBackup:(path:string)=>invoke<void>('validate_backup',{path}),
  restore:(path:string)=>invoke<void>('restore_backup',{path}),
  search:(query:string)=>invoke<SearchHit[]>('global_search',{query}),
  addCatalog:(draft:{parentId:string|null;name:string;yearFrom:number|null;yearTo:number|null})=>invoke<void>('add_catalog_entry',{draft}),
  removeCatalog:(id:string)=>invoke<void>('delete_catalog_entry',{id}),
}
