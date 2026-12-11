import type {AdminIdentity} from './types'

export const desktopPermission='desktop-notifications:write'
export const alertEvents=[['appointment.created','新顾客预约'],['appointment.reschedule_requested','顾客改约申请'],['appointment.overdue','预约待确认超时'],['chat.new','顾客新咨询']] as const
export type DesktopAlertSettings={revision:number;savedAt?:string;enabled:boolean;desktopEnabled:boolean;soundEnabled:boolean;speechEnabled:boolean;sound:'dingdong'|'soft-alarm';volume:number;speechText:string;events:string[]}
export const defaultDesktopAlerts:DesktopAlertSettings={revision:0,enabled:true,desktopEnabled:true,soundEnabled:true,speechEnabled:true,sound:'dingdong',volume:60,speechText:'叮咚，您有一条新的顾客预约消息，请尽快查看！',events:['appointment.created']}
// An older server can still show existing desktop popups, but must not invent an audio policy.
export const legacyDesktopAlerts:DesktopAlertSettings={...defaultDesktopAlerts,soundEnabled:false,speechEnabled:false}
export function desktopAdmin(me:AdminIdentity){return me.hq&&me.roleIds?.includes('hq')===true&&me.permissions.includes(desktopPermission)}
export function validDesktopAlerts(value:unknown):value is DesktopAlertSettings{
  if(!value||typeof value!=='object')return false
  const v=value as DesktopAlertSettings
  return ['enabled','desktopEnabled','soundEnabled','speechEnabled'].every(k=>typeof (v as unknown as Record<string,unknown>)[k]==='boolean')&&Number.isInteger(v.revision)&&v.revision>=0&&Number.isInteger(v.volume)&&v.volume>=0&&v.volume<=100&&['dingdong','soft-alarm'].includes(v.sound)&&typeof v.speechText==='string'&&v.speechText.trim().length>0&&v.speechText.length<=180&&!/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v.speechText)&&Array.isArray(v.events)&&v.events.length>0&&new Set(v.events).size===v.events.length&&v.events.every(e=>alertEvents.some(([code])=>code===e))
}
export function announcement(settings:DesktopAlertSettings,event:string){return settings.speechText.replaceAll('{消息类型}',alertEvents.find(([id])=>id===event)?.[1]||'后台通知')}
