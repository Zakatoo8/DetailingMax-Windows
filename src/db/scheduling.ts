import { invoke } from '../lib/track'

export interface WorkResource { id: number | null; kind: 'bay' | 'worker'; name: string; archived: boolean }
export const scheduling = {
  list: () => invoke<WorkResource[]>('list_work_resources'),
  save: (draft: WorkResource) => invoke<void>('save_work_resource', { draft }),
}
