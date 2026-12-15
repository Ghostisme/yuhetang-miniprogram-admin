import type {AdminIdentity} from './types'

export const desktopPermission='desktop-notifications:write'
export const desktopVolumePermission='desktop-notifications:volume'
export const alertEvents=[['appointment.created','新顾客预约'],['appointment.reschedule_requested','顾客改约申请'],['appointment.overdue','预约待确认超时'],['chat.new','顾客新咨询']] as const
export type AlertEvent=typeof alertEvents[number][0]
export type SpeechTexts=Record<AlertEvent,string>
export const defaultSpeechTexts:SpeechTexts={
  'appointment.created':'叮咚，您有一条新的顾客预约消息，请尽快查看！',
  'appointment.reschedule_requested':'叮咚，您有一条顾客改约申请，请尽快处理！',
  'appointment.overdue':'叮咚，您有一条预约待确认超时提醒，请尽快处理！',
  'chat.new':'叮咚，您有一条新的顾客咨询消息，请尽快回复！',
}
export type DesktopAlertSettings={revision:number;savedAt?:string;enabled:boolean;desktopEnabled:boolean;soundEnabled:boolean;speechEnabled:boolean;sound:'dingdong'|'soft-alarm';volume:number;speechText:string;speechTexts:SpeechTexts;events:string[]}
export const defaultDesktopAlerts:DesktopAlertSettings={revision:0,enabled:true,desktopEnabled:true,soundEnabled:true,speechEnabled:true,sound:'dingdong',volume:60,speechText:defaultSpeechTexts['appointment.created'],speechTexts:{...defaultSpeechTexts},events:['appointment.created']}
// An older server can still show existing desktop popups, but must not invent an audio policy.
export const legacyDesktopAlerts:DesktopAlertSettings={...defaultDesktopAlerts,soundEnabled:false,speechEnabled:false}
export function desktopAdmin(me:AdminIdentity){return me.hq&&me.roleIds?.includes('hq')===true&&me.permissions.includes(desktopPermission)}
export function desktopVolumeAdmin(me:AdminIdentity){return me.hq&&me.permissions.includes(desktopVolumePermission)}
const validSpeech=(text:unknown):text is string=>typeof text==='string'&&text.trim().length>0&&text.length<=180&&!/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(text)
export function validDesktopAlerts(value:unknown):value is DesktopAlertSettings{
  if(!value||typeof value!=='object')return false
  const v=value as DesktopAlertSettings
  return ['enabled','desktopEnabled','soundEnabled','speechEnabled'].every(k=>typeof (v as unknown as Record<string,unknown>)[k]==='boolean')&&Number.isInteger(v.revision)&&v.revision>=0&&Number.isInteger(v.volume)&&v.volume>=0&&v.volume<=100&&['dingdong','soft-alarm'].includes(v.sound)&&validSpeech(v.speechText)&&!!v.speechTexts&&typeof v.speechTexts==='object'&&!Array.isArray(v.speechTexts)&&Object.keys(v.speechTexts).length===alertEvents.length&&alertEvents.every(([code])=>validSpeech(v.speechTexts[code]))&&v.speechText===v.speechTexts['appointment.created']&&Array.isArray(v.events)&&v.events.length>0&&new Set(v.events).size===v.events.length&&v.events.every(e=>alertEvents.some(([code])=>code===e))
}
/** Older stored configurations only customized the new-appointment announcement. */
export function normalizeDesktopAlerts(value:unknown):DesktopAlertSettings|null{
  if(!value||typeof value!=='object')return null
  const raw=value as Record<string,unknown>
  const normalized=raw.speechTexts===undefined?{...raw,speechTexts:{...defaultSpeechTexts,'appointment.created':raw.speechText}}:raw
  return validDesktopAlerts(normalized)?normalized:null
}
export function announcement(settings:DesktopAlertSettings,event:string){
  const match=alertEvents.find(([id])=>id===event)
  return (match?settings.speechTexts[match[0]]:'您有一条新的后台消息，请尽快查看！').replaceAll('{消息类型}',match?.[1]||'后台通知')
}
