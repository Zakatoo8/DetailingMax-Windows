import { invoke } from '../lib/track'

export interface AppointmentDraft {
  bayId?:number|null; workerId?:number|null; allowOverlap?:boolean; createOrder?:boolean;
  id?:number; startsAt:string; durationMinutes:number; name:string; phone:string; plate:string
  generationId:string; orderId:number|null; comment:string
}
export interface Appointment extends AppointmentDraft {
  id:number;clientId:number;vehicleId:number;brand:string;model:string
}
export const appointments={
  list:(start:Date,end:Date)=>invoke<Appointment[]>('list_appointments',{start:start.toISOString(),end:end.toISOString()}),
  forOrder:(orderId:number)=>invoke<Appointment[]>('list_appointments',{start:'',end:'',orderId}),
  save:(draft:AppointmentDraft)=>invoke<void>('save_appointment',{draft}),
  remove:(id:number)=>invoke<void>('delete_appointment',{id}),
}
