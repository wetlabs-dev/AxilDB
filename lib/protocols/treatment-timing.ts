import { calendarDayIndexInTimeZone, dateInputValue, parseDateTimeLocal } from '../time'

export function applicationDelay(dueAt: Date, appliedAt: Date, timezone: string) {
  return Math.max(0, calendarDayIndexInTimeZone(appliedAt, timezone) - calendarDayIndexInTimeZone(dueAt, timezone))
}

export function documentedInterval(days:number|null):days is number {
  return days!==null&&Number.isSafeInteger(days)&&days>0
}

// The product safety check uses elapsed 24-hour periods, even across a clock change.
export function applicationEligibility(projected: Date, appliedAt: Date, minimumDays: number) {
  if (!documentedInterval(minimumDays)) throw Error('Review the minimum application interval.')
  return new Date(Math.max(+projected, +appliedAt + minimumDays * 86400000))
}

// Reject skipped and repeated clock minutes. A local input has no UTC offset
// with which to distinguish the two sides of a daylight-saving transition.
export function postponedTime(value:string,timeZone:string){
  const time=parseDateTimeLocal(value,timeZone)
  if(!time||!Number.isFinite(+time)) throw Error('Invalid local treatment time.')
  const clock=new Intl.DateTimeFormat('en-GB',{timeZone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  const matches=(at:Date)=>dateInputValue(at,timeZone)+'T'+clock.format(at)===value
  if(!matches(time)||[-120,-60,-30,30,60,120].some(n=>matches(new Date(+time+n*60000))))
    throw Error('Choose an unambiguous local treatment time.')
  return time
}
