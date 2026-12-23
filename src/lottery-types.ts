export type Participant={id:string;dept:string;name:string;alias:string;label:string;nick:string;drawable:boolean;enabled:boolean;signed:boolean;signedAt:string|null;signMethod:string;wechatBound:boolean;hasAvatar:boolean;weight?:number;tags?:string[];hireDate?:string}
export type PrizeRule={pool?:string[];reserved?:string[]}
export type Prize={id:string;code:string;name:string;roundName:string;image:string;total:number;batch:number;sortOrder:number;enabled:boolean;drawn:number;remaining:number;rule?:PrizeRule}
export type Winner={id:string;prizeId:string;participantId:string;drawId:string;voided:boolean;createdAt:string;name:string;dept:string;label:string;nick:string;hasAvatar:boolean}
export type Rule={id:string;name:string;enabled:boolean;match:'TAG'|'DEPT'|'LABEL'|'HIRED_AFTER';value:string;matchBlank:boolean;effect:'ONLY_PRIZES'|'EXCLUDE_PRIZES'|'WEIGHT';prizes:string[];percent:number}
export type EventConfig={subtitle:string;notice:string;promotion:string;signInOpen:boolean;requireSignIn:boolean;oneWinEach:boolean;showWinners:boolean}
export type LotteryEvent={id:string;scene:string;title:string;enabled:boolean;revision:number;config:EventConfig;participants:Participant[];prizes:Prize[];winners:Winner[];walkins:{id:string;name:string;dept:string;status:string;createdAt:string}[];canConfigureRules:boolean;rules?:Rule[]}
export type StageState={title:string;signed:number;total:number;recent:{id:string;name:string;dept:string;label:string;signSeq:number;hasAvatar:boolean}[];prizes:Prize[];winners:Winner[]}
export type Simulation={rounds:number;prizes:{id:string;remaining:number;eligible:number;averageFilled:number}[];chances:Record<string,number>}
export const lotteryBase='/api/admin/lottery/events'
export const avatarUrl=(id:string)=>`/api/lottery-avatars/${encodeURIComponent(id)}`

/** Rows copied from Excel. A header row decides the columns; without one: department, label, name. */
export function parsePeople(text:string):{rows:Record<string,unknown>[];error:string}{
  const columns:Record<string,string>={门店:'dept',部门:'dept','门店/类别':'dept',工号:'label',身份:'label','工号/身份':'label',职位:'label',姓名:'name',别名:'alias',花名册姓名:'alias',微信名:'nick',入职日期:'hireDate',标签:'tags'}
  const lines=text.split(/\r?\n/).filter(line=>line.trim()).map(line=>line.split(/\t|,|，/).map(cell=>cell.trim()))
  if(!lines.length)return {rows:[],error:'请先粘贴名单。'}
  const header=lines[0].some(cell=>cell==='姓名')?lines.shift()!:['门店','身份','姓名'],keys=header.map(cell=>columns[cell]||'')
  if(!keys.includes('name')||!keys.includes('dept'))return {rows:[],error:'表头需要包含“门店”和“姓名”。'}
  const rows:Record<string,unknown>[]=[]
  for(const [index,line] of lines.entries()){
    const row:Record<string,unknown>={}
    keys.forEach((key,i)=>{if(key)row[key]=line[i]||''})
    if(!row.name||!row.dept)return {rows:[],error:`第 ${index+1} 行缺少门店或姓名。`}
    if(row.hireDate){
      const date=String(row.hireDate).match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/)
      if(!date)return {rows:[],error:`第 ${index+1} 行入职日期格式不正确，请用 2026-01-06 这种格式。`}
      row.hireDate=`${date[1]}-${date[2].padStart(2,'0')}-${date[3].padStart(2,'0')}`
    }
    rows.push(row)
  }
  return {rows,error:''}
}
/** One name per line. A department on the same line resolves people who share a name. */
export function matchNames(text:string,people:Participant[]):{ids:string[];missing:string[]}{
  const ids=new Set<string>(),missing:string[]=[]
  for(const line of text.split(/\r?\n|、/).map(value=>value.trim()).filter(Boolean)){
    const cells=line.split(/[\s,，]+/),named=people.filter(p=>cells.includes(p.name)||(!!p.alias&&cells.includes(p.alias)))
    const found=named.length>1?named.filter(p=>cells.some(cell=>cell===p.dept)):named
    if(found.length===1)ids.add(found[0].id);else missing.push(line)
  }
  return {ids:[...ids],missing}
}
export function shuffled<T>(items:T[]):T[]{const out=[...items];for(let i=out.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[out[i],out[j]]=[out[j],out[i]]}return out}
