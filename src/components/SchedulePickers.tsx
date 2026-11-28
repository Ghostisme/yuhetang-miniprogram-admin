import {DatePicker,TimePicker} from 'antd'
import zhCN from 'antd/es/date-picker/locale/zh_CN'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import {dateInput} from '../api'

export const scheduleDateValue=(value:string)=>{
  const date=dayjs(value)
  return /^\d{4}-\d{2}-\d{2}$/.test(value)&&date.isValid()&&date.format('YYYY-MM-DD')===value?date:null
}
const timeValue=(value:string)=>/^\d{2}:\d{2}$/.test(value)?dayjs(`2000-01-01T${value}:00`):null

export function ScheduleDatePicker({value,onChange,label,disabled=false}:{value:string;onChange:(value:string)=>void;label:string;disabled?:boolean}){
  return <DatePicker className="schedule-picker" aria-label={label} locale={zhCN} format="YYYY-MM-DD" inputReadOnly value={scheduleDateValue(value)} disabled={disabled} minDate={dayjs(dateInput())} maxDate={dayjs(dateInput(366))} onChange={date=>onChange(date?.format('YYYY-MM-DD')||'')} placeholder="选择日期"/>
}

export function ScheduleTimePicker({value,onChange,label,disabled=false,allowed}:{value:string;onChange:(value:string)=>void;label:string;disabled?:boolean;allowed?:string[]}){
  return <TimePicker className="schedule-picker" aria-label={label} locale={zhCN} format="HH:mm" inputReadOnly value={timeValue(value)} disabled={disabled} showNow={false} needConfirm allowClear={false} hideDisabledOptions={!!allowed} disabledTime={allowed?()=>({
    disabledHours:()=>Array.from({length:24},(_,hour)=>hour).filter(hour=>!allowed.some(time=>Number(time.slice(0,2))===hour)),
    disabledMinutes:(hour)=>Array.from({length:60},(_,minute)=>minute).filter(minute=>!allowed.includes(`${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}`)),
  }):undefined} onChange={time=>{const next=time?.format('HH:mm')||'';if(!allowed||allowed.includes(next))onChange(next)}} placeholder="选择开始时段"/>
}
