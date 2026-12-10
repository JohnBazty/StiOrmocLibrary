import { formatMmDdYyTime } from '../../lib/date-format'

export function fineMoney(value:number){return new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(value)}
export function fineDate(value:string|null){return formatMmDdYyTime(value, '—')}
export function today(){const now=new Date();return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`}
export function currentMonth(){return today().slice(0,7)}
