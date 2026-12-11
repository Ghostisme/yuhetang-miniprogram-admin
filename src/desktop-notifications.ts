import {oncePerNotification} from './notification-receipts'
import {audioReady,playNotificationAudio} from './notification-audio'
import {legacyDesktopAlerts,type DesktopAlertSettings} from './desktop-alert-settings'
const key=(userId:string)=>`yht-desktop-notifications:${userId}`
export function desktopEnabled(userId:string){return localStorage.getItem(key(userId))!=='off'}
export function setDesktopEnabled(userId:string,enabled:boolean){localStorage.setItem(key(userId),enabled?'on':'off')}
export function desktopAllowed(userId:string){return desktopEnabled(userId)&&'Notification'in window&&Notification.permission==='granted'}

/** Persist a bounded set per account so multiple tabs do not repeat the same desktop alert. */
export async function showDesktop(userId:string,id:string,title:string,options:NotificationOptions,onClick:()=>void,settings:DesktopAlertSettings=legacyDesktopAlerts,event=''){
  if(!settings.enabled)return
  const tasks:Promise<unknown>[]=[]
  if(settings.desktopEnabled&&desktopAllowed(userId))tasks.push(oncePerNotification('desktop',userId,id,()=>{
    const notice=new Notification(title,{...options,silent:true,tag:`yht-${id}`,icon:'/favicon.svg'})
    notice.onclick=()=>{notice.close();window.focus();onClick()}
  }))
  if(settings.events.includes(event)&&settings.volume>0&&(settings.soundEnabled||settings.speechEnabled)&&audioReady())tasks.push(oncePerNotification('audio',userId,id,()=>playNotificationAudio(settings,event).catch(()=>{window.dispatchEvent(new Event('yht-audio-playback-failed'))})))
  await Promise.all(tasks)
}
