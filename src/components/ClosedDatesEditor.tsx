import EntryListEditor,{uniqueEntries} from './EntryListEditor'
import {ScheduleDatePicker,scheduleDateValue} from './SchedulePickers'

export const closedDates=uniqueEntries
export function invalidClosedDate(values:string[]){
  return closedDates(values).find(value=>{
    if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return true
    const date=new Date(`${value}T00:00:00Z`)
    return !Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==value
  })
}

export default function ClosedDatesEditor(props:{value:string[];onChange:(value:string[])=>void;disabled?:boolean}){
  return <EntryListEditor {...props} className="closed-dates-editor" label="休店日期" unit="个日期" addLabel="添加日期" batchLabel="休店日期（每行一个，或用逗号分隔）" type="date" reorder={false} separator={/\r\n|[\r\n,，]/} renderInput={(value,index,onChange)=><div className="closed-date-picker"><ScheduleDatePicker value={value} onChange={onChange} label={`休店日期第 ${index+1} 个日期`} disabled={props.disabled}/>{value&&!scheduleDateValue(value)&&<small role="alert">{value} 无效，请重新选择日期</small>}</div>} hint="每个日期表示整日休店；可选择多个日期，点击 − 删除，保存预约规则后生效。当天如已有临时安排，请先移除，避免重复设置。"/>
}
