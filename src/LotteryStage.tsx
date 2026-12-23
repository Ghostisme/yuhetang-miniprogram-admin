import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {Maximize,X} from 'lucide-react'
import {api,newId} from './api'
import {startPolling} from './polling'
import {avatarUrl,lotteryBase,shuffled,type LotteryEvent,type StageState,type Winner} from './lottery-types'
import './lottery-stage.css'

type Face={id:string;name:string;dept:string;label:string;hasAvatar:boolean}
function Avatar({face}:{face:Face}){return face.hasAvatar?<img src={avatarUrl(face.id)} alt=""/>:<span className="ls-initial">{[...face.name].slice(-2).join('')}</span>}
const winnerFace=(winner:Winner):Face=>({id:winner.participantId,name:winner.name,dept:winner.dept,label:winner.label,hasAvatar:winner.hasAvatar})

/** Full-screen check-in wall and draw. Rolling faces are decoration; the server returns the winners. */
export default function LotteryStage({event,canDraw,onClose}:{event:LotteryEvent;canDraw:boolean;onClose:()=>void}){
  const root=useRef<HTMLDivElement>(null),people=useRef<Face[]>(event.participants.filter(p=>p.enabled&&p.drawable))
  const [state,setState]=useState<StageState|null>(null),[view,setView]=useState<'signin'|'draw'>('signin'),[prizeId,setPrizeId]=useState(event.prizes.find(p=>p.enabled&&p.remaining>0)?.id||event.prizes[0]?.id||'')
  const [faces,setFaces]=useState<Face[]>([]),[phase,setPhase]=useState<'idle'|'rolling'|'settling'|'done'>('idle'),[error,setError]=useState('')
  const timer=useRef<ReturnType<typeof setInterval>|undefined>(undefined),request=useRef('')
  const prizes=(state?.prizes||event.prizes).filter(p=>p.enabled),prize=prizes.find(p=>p.id===prizeId)
  const url=`${lotteryBase}/${event.id}`
  async function refresh(){try{setState(await api<StageState>(url+'/stage'));setError('')}catch(cause){setError((cause as Error).message)}}
  useEffect(()=>startPolling(refresh,3000),[event.id])
  useEffect(()=>{const overflow=document.body.style.overflow;document.body.style.overflow='hidden';root.current?.focus();return()=>{clearInterval(timer.current);document.body.style.overflow=overflow;if(document.fullscreenElement)void document.exitFullscreen().catch(()=>{})}},[])
  function start(){
    if(!prize||prize.remaining<=0||!people.current.length)return
    const count=Math.min(prize.batch,prize.remaining)
    // A request that timed out keeps its id, so trying again shows the original winners.
    request.current=request.current||newId();setError('')
    const roll=()=>setFaces(shuffled(people.current).slice(0,count))
    roll();clearInterval(timer.current);timer.current=setInterval(roll,90);setPhase('rolling')
  }
  async function stop(){
    if(!prize||phase!=='rolling')return
    setPhase('settling')
    try{
      const result=await api<{winners:Winner[]}>(url+'/draw',{method:'POST',body:JSON.stringify({prizeId:prize.id,requestId:request.current}),timeoutMessage:'网络较慢，请再点一次，结果不会重复抽取。'})
      clearInterval(timer.current);request.current='';setFaces(result.winners.map(winnerFace));setPhase('done');void refresh()
    }catch(cause){clearInterval(timer.current);setPhase('idle');setFaces([]);setError((cause as Error).message)}
  }
  const toggle=()=>{if(phase==='rolling')void stop();else if(phase!=='settling')start()}
  function choose(id:string){if(phase==='rolling'||phase==='settling')return;request.current='';setPrizeId(id);setFaces([]);setPhase('idle');setError('')}
  const shown=phase==='idle'&&prize&&state?state.winners.filter(w=>w.prizeId===prize.id).map(winnerFace):faces
  return createPortal(<div className="lottery-stage" ref={root} tabIndex={-1} role="dialog" aria-label="抽奖大屏" onKeyDown={e=>{if(e.target===root.current&&e.code==='Space'&&view==='draw'&&canDraw){e.preventDefault();toggle()}}}>
    <header><h1>{state?.title||event.title}</h1><nav>
      <button className={view==='signin'?'on':''} onClick={()=>{if(phase!=='rolling'&&phase!=='settling')setView('signin')}}>签到墙</button><button className={view==='draw'?'on':''} onClick={()=>{setView('draw');root.current?.focus()}}>抽奖</button>
      <button aria-label="全屏" onClick={()=>{void root.current?.requestFullscreen?.().catch(()=>{})}}><Maximize size={18}/></button><button aria-label="关闭大屏" disabled={phase==='settling'} onClick={onClose}><X size={20}/></button>
    </nav></header>
    {error&&<div className="ls-error" role="alert">{error}</div>}
    {view==='signin'&&<main className="ls-sign"><div className="ls-count"><strong>{state?.signed??0}</strong><span>/ {state?.total??0} 人已签到</span></div>
      <div className="ls-wall">{state?.recent.map((person,index)=><div className={`ls-face${index===0?' latest':''}`} key={person.id}><Avatar face={person}/><b>{person.name}</b><small>{person.dept}</small></div>)}</div>
      {state&&!state.recent.length&&<p className="ls-empty">等待第一位伙伴签到</p>}</main>}
    {view==='draw'&&<main className="ls-draw"><div className="ls-prizes">{prizes.map(item=><button key={item.id} className={item.id===prizeId?'on':''} onClick={e=>{choose(item.id);e.currentTarget.blur();root.current?.focus()}}><span>{item.roundName}</span><b>{item.name}</b><small>{item.drawn} / {item.total}</small></button>)}</div>
      <section><h2>{prize?.name||'请先设置奖项'}</h2>{prize?.image&&!shown.length&&<img className="ls-prize-image" src={prize.image} alt=""/>}
        <div className={`ls-slots ${phase}`} data-size={shown.length>20?'small':shown.length>6?'medium':'large'}>{shown.map((face,index)=><div className="ls-face" key={phase==='rolling'||phase==='settling'?index:face.id}><Avatar face={face}/><b>{face.name}</b><small>{[face.dept,face.label].filter(Boolean).join(' · ')}</small></div>)}</div>
        {canDraw&&<button className="ls-go" disabled={!prize||phase==='settling'||(phase!=='rolling'&&prize.remaining<=0)} onClick={e=>{e.currentTarget.blur();root.current?.focus();toggle()}}>{phase==='rolling'?'停':phase==='settling'?'正在揭晓':!prize?'暂无奖项':prize.remaining<=0?'本奖项已抽完':prize.drawn?`继续抽取，还剩 ${prize.remaining} 名`:'开始抽奖'}</button>}
      </section></main>}
  </div>,document.body)
}
