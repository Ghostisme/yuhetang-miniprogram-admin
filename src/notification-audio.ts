import {announcement,type DesktopAlertSettings} from './desktop-alert-settings'

let context:AudioContext|undefined,armed=false,generation=0,busy=false
const minAudibleVolume=.72
const changed=()=>window.dispatchEvent(new Event('yht-audio-state-changed'))
export function notificationVolume(volume:number){return minAudibleVolume+(1-minAudibleVolume)*Math.min(100,Math.max(0,volume))/100}
export function pcAudioSupported(){return typeof AudioContext!=='undefined'&&window.matchMedia('(pointer: fine)').matches}
export function audioReady(){return armed&&context?.state==='running'}
export function speechSupported(){return 'speechSynthesis'in window&&'SpeechSynthesisUtterance'in window}
/** Must be called directly from a click; never pretends to bypass browser autoplay rules. */
export async function activateAudio(){
  if(!pcAudioSupported())throw new Error('当前设备不支持 PC 提示音，请使用电脑上的新版 Chrome 或 Edge。')
  context??=new AudioContext();await context.resume();armed=context.state==='running';changed()
  if(!armed)throw new Error('浏览器尚未允许播放声音，请再次点击启用，并检查网站声音权限。')
}
export function stopNotificationAudio(){generation++;window.speechSynthesis?.cancel();armed=false;if(context?.state==='running')void context.suspend().catch(()=>{});changed()}
async function chime(settings:DesktopAlertSettings){
  if(!context)return
  const start=context.currentTime,notes=settings.sound==='dingdong'?[[783.99,0],[659.25,.38]]:[[523.25,0],[659.25,.26],[783.99,.52]]
  // The previous 0.18 cap left the chime about 15 dB below full scale even at
  // a saved volume of 100%. Use the full configured gain and limit peaks near 0 dB.
  const master=context.createGain(),compressor=context.createDynamicsCompressor()
  master.gain.value=notificationVolume(settings.volume)
  compressor.threshold.value=-1;compressor.knee.value=0;compressor.ratio.value=20;compressor.attack.value=.003;compressor.release.value=.15
  master.connect(compressor);compressor.connect(context.destination)
  for(const [frequency,offset] of notes)for(const [multiple,strength] of [[1,1],[2,.2],[3,.07]]){
    const oscillator=context.createOscillator(),gain=context.createGain(),at=start+offset
    oscillator.type='sine';oscillator.frequency.value=frequency*multiple
    gain.gain.setValueAtTime(.0001,at);gain.gain.exponentialRampToValueAtTime(strength,at+.012);gain.gain.exponentialRampToValueAtTime(.0001,at+.85)
    oscillator.connect(gain);gain.connect(master);oscillator.start(at);oscillator.stop(at+.9)
    oscillator.onended=()=>{oscillator.disconnect();gain.disconnect()}
  }
  await new Promise(resolve=>setTimeout(resolve,1450));master.disconnect();compressor.disconnect()
}
async function speak(settings:DesktopAlertSettings,event:string,version:number){
  if(!speechSupported())return
  const synth=window.speechSynthesis,utterance=new SpeechSynthesisUtterance(announcement(settings,event))
  utterance.lang='zh-CN';utterance.rate=.95;utterance.pitch=1.05;utterance.volume=notificationVolume(settings.volume)
  const voices=synth.getVoices(),chinese=voices.filter(v=>/^zh[-_]/i.test(v.lang))
  utterance.voice=chinese.find(v=>v.localService&&/^zh[-_]CN$/i.test(v.lang))||chinese.find(v=>v.localService)||chinese[0]||null
  await new Promise<void>((resolve,reject)=>{
    const timeout=setTimeout(()=>{synth.cancel();reject(new Error('语音播报超时，请检查系统中文语音及网站声音权限。'))},25000)
    utterance.onend=()=>{clearTimeout(timeout);resolve()}
    utterance.onerror=event=>{clearTimeout(timeout);if(version!==generation||event.error==='canceled'||event.error==='interrupted')resolve();else reject(new Error('语音未能播放，请检查系统中文语音及网站声音权限。'))}
    synth.speak(utterance)
  })
}
export async function playNotificationAudio(settings:DesktopAlertSettings,event='appointment.created'){
  if(!settings.enabled||!audioReady()||busy||!settings.events.includes(event)||(!settings.soundEnabled&&!settings.speechEnabled))return false
  const version=generation;busy=true
  try{if(settings.soundEnabled)await chime(settings);if(version===generation&&settings.speechEnabled)await speak(settings,event,version);return version===generation}
  finally{busy=false}
}
