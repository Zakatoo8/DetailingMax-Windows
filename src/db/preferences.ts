import { invoke } from '@tauri-apps/api/core'

export type SearchHit={kind:'client'|'order'|'stock'|'special'|'service';id:number;name:string;detail:string}
export const preferences={
  info:()=>invoke<{version:string;path:string}>('get_app_info'),
  backup:(path:string)=>invoke<void>('create_backup',{path}),
  checkBackup:(path:string)=>invoke<void>('validate_backup',{path}),
  restore:(path:string)=>invoke<void>('restore_backup',{path}),
  search:(query:string)=>invoke<SearchHit[]>('global_search',{query}),
  addCatalog:(draft:{parentId:string|null;name:string;yearFrom:number|null;yearTo:number|null})=>invoke<void>('add_catalog_entry',{draft}),
  removeCatalog:(id:string)=>invoke<void>('delete_catalog_entry',{id}),
}
