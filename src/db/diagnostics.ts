import { invoke } from '../lib/track'

export const diagnostics={
  info:()=>invoke<{detailed:boolean;size:number}>('diagnostics_info'),
  detailed:(enabled:boolean)=>invoke<void>('set_diagnostics_detailed',{enabled}),
  clear:()=>invoke<void>('clear_diagnostics'),
  folder:()=>invoke<void>('open_diagnostics_folder'),
  brief:()=>invoke<string>('diagnostics_brief'),
  export:(includeDatabase=false)=>invoke<string>('export_diagnostics',{includeDatabase}),
}
