import { createHash } from 'node:crypto'
import type { Pool, PoolConnection, RowDataPacket } from '../../config/db.js'
import { db } from '../../config/db.js'
import { HttpError } from '../../core/http-error.ts'
import { requireLibraryActor } from '../../core/library-permissions.ts'
import { validateAttendanceCredential } from './attendance-credential.service.ts'
import { attendancePurposes } from './attendance.validation.ts'
import { manilaDate, localTimestamp } from './attendance-intervals.ts'
import { decodeClosureReason, manilaNowParts } from '../notifications/library-schedule.validation.ts'
import { notifyStaffRolesSafe } from '../notifications/transaction-notifications.ts'
import { evaluateLibraryState, parseAttendancePolicy, parseOperationalEvent, type AttendancePolicy, type OperationalEvent } from './attendance-operations.policy.ts'

type Query=Pick<PoolConnection,'execute'>
async function rows(q:Query,sql:string,values:any[]=[]){const [r]=await q.execute<RowDataPacket[]>(sql,values);return r}
const fail=(code:string,message:string,status=409)=>new HttpError(status,code,message)
export async function completeExpiredEvents(q: Query, now = new Date()) {
  try {
    await q.execute(
      `UPDATE library_operational_events
          SET lifecycle_status = 'Completed', row_version = row_version + 1, updated_at = NOW()
        WHERE lifecycle_status = 'Active' AND ends_at <= ?`,
      [now],
    )
  } catch {
    /* Read-only queries or older schemas fall back to dynamic status filtering. */
  }
}

export async function listAttendancePurposes(q: Query) {
  try {
    const list = await rows(
      q,
      `SELECT purpose_id, name, counts_seat, service_kind, is_active, sort_order
         FROM attendance_purposes
        ORDER BY sort_order ASC, purpose_id ASC`,
    )
    if (list.length) {
      return list.map((row) => ({
        purposeId: Number(row.purpose_id),
        name: String(row.name),
        countsSeat: Boolean(row.counts_seat),
        serviceKind: String(row.service_kind) as 'General' | 'Borrowing' | 'Printing',
        isActive: Boolean(row.is_active),
        sortOrder: Number(row.sort_order),
      }))
    }
  } catch {
    /* Fallback to built-in purposes before migration 090 is applied. */
  }
  return attendancePurposes.map((name, idx) => ({
    purposeId: idx + 1,
    name,
    countsSeat: !['Printing', 'Photocopy'].includes(name),
    serviceKind: (['Printing', 'Photocopy'].includes(name) ? 'Printing' : name === 'Book Borrowing' ? 'Borrowing' : 'General') as 'General' | 'Borrowing' | 'Printing',
    isActive: true,
    sortOrder: (idx + 1) * 10,
  }))
}

export async function attendancePolicy(q:Query):Promise<AttendancePolicy>{
 const r=(await rows(q,'SELECT * FROM attendance_operation_settings WHERE settings_id=1'))[0]
 return {servicePurposes:r?.service_purposes??['Printing'],preclosingMinutes:r?.preclosing_minutes==null?null:Number(r.preclosing_minutes),configured:Boolean(r?.configured),version:Number(r?.row_version??1)}
}
export async function libraryState(q:Query,now=new Date()) {
 const date=manilaDate(now),weekday=((new Date(`${date}T00:00:00Z`).getUTCDay()+6)%7)+1
 const policy=await attendancePolicy(q),schedule=(await rows(q,'SELECT is_open,opens_at,closes_at FROM library_operating_schedule WHERE day_of_week=?',[weekday]))[0]
 const closedRows=await rows(q,'SELECT * FROM library_closed_days WHERE closed_date=?',[date])
 const nowHHMM=manilaNowParts(now).time
 const closed=closedRows.some(row=>{
  const decoded=decodeClosureReason(String(row.reason??''))
  if(decoded.startsAt&&decoded.endsAt)return nowHHMM>=decoded.startsAt&&nowHHMM<decoded.endsAt
  return true
 })
 const base=Number((await rows(q,'SELECT seat_capacity FROM library_profile_settings WHERE settings_id=1'))[0]?.seat_capacity??80)
 const events=await rows(q,"SELECT * FROM library_operational_events WHERE lifecycle_status='Active' AND starts_at<=? AND ends_at>? ORDER BY starts_at,event_id",[now,now]) as OperationalEvent[]
 const state=evaluateLibraryState(now,policy,schedule as any,closed,base,events)
 const occupancy=(await rows(q,`SELECT COUNT(*) FILTER (WHERE COALESCE(seat_visit,NOT(reason_for_visit=ANY(?::text[])))) AS seats,
  COUNT(*) FILTER (WHERE NOT COALESCE(seat_visit,NOT(reason_for_visit=ANY(?::text[])))) AS services FROM attendance_logs WHERE time_out IS NULL`,[policy.servicePurposes,policy.servicePurposes]))[0]
 const current=Number(occupancy?.seats??0),serviceVisits=Number(occupancy?.services??0)
 return {...state,baseCapacity:base,policy,current,serviceVisits,totalInside:current+serviceVisits,available:Math.max(0,state.capacity-current),percentage:state.capacity?Math.round(current/state.capacity*100):0,overCapacity:current>state.capacity}
}

/** Desk service checks share the same lock and event policy as entrance scans. */
export async function requireOperationalService(q:Query,service:'Borrowing'|'Printing',now=new Date()){

 await rows(q,'SELECT settings_id FROM library_profile_settings WHERE settings_id=1 FOR UPDATE')
 const state=await libraryState(q,now)
 if(!(service==='Borrowing'?state.allowBorrowing:state.allowPrinting))throw fail('LIBRARY_SERVICE_CLOSED',`${service} is closed for operating hours or the current scheduled event.`)
}

/** Uses intended local cutoff timestamps even when recovery runs after a restart. */
export async function closeAttendanceAtCutoff(q:Query,now=new Date()) {
 const policy=await attendancePolicy(q)
 if(!policy.configured||!policy.preclosingMinutes)return {closed:0}
 const result=await rows(q,`UPDATE attendance_logs al SET
  checked_out_at=GREATEST(COALESCE(al.checked_in_at,al.attendance_date+al.time_in),(al.attendance_date + COALESCE(s.closes_at,TIME '19:00:00')) - (? * INTERVAL '1 minute')),
  time_out=GREATEST(COALESCE(al.checked_in_at,al.attendance_date+al.time_in),(al.attendance_date + COALESCE(s.closes_at,TIME '19:00:00')) - (? * INTERVAL '1 minute'))::time,
  checkout_source='Automatic closing',checked_out_by_user_id=NULL
  FROM library_operating_schedule s
  WHERE s.day_of_week=EXTRACT(ISODOW FROM al.attendance_date) AND al.time_out IS NULL
   AND (al.attendance_date + COALESCE(s.closes_at,TIME '19:00:00'))-(? * INTERVAL '1 minute') <= (?::timestamptz AT TIME ZONE 'Asia/Manila')
  RETURNING al.log_id`,[policy.preclosingMinutes,policy.preclosingMinutes,policy.preclosingMinutes,now])
 // The compatibility adapter wraps UPDATE results as a header.
 return {closed:Number((result as any).affectedRows??0)}
}

export function createAttendanceOperations(pool:Pool=db,clock=()=>new Date()) {
 async function transaction<T>(fn:(c:PoolConnection)=>Promise<T>){const c=await pool.getConnection();try{await c.beginTransaction();const result=await fn(c);await c.commit();return result}catch(e){await c.rollback();throw e}finally{c.release()}}
 async function receipt(c:Query,r:RowDataPacket,visitor:any,duplicate:boolean){const state=await libraryState(c,clock());const log=(await rows(c,'SELECT checked_in_at,checked_out_at,reason_for_visit FROM attendance_logs WHERE log_id=?',[r.log_id]))[0];return {duplicate,action:r.action,message:duplicate?'This scan was already recorded.':r.action==='Entry'?'Library entry recorded.':'Library exit recorded.',visitor,attendance:{logId:Number(r.log_id),checkedInAt:log.checked_in_at,checkedOutAt:log.checked_out_at,purpose:log.reason_for_visit},occupancy:state}}
 async function record(c:PoolConnection,actor:number,b:any,visitor:Awaited<ReturnType<typeof validateAttendanceCredential>>,request:string,digest:string,now:Date){
    const prior=(await rows(c,'SELECT * FROM attendance_scan_receipts WHERE request_id=?',[request]))[0]
    if(prior){if(Number(prior.user_id)!==visitor.userId||Number(prior.actor_account_id)!==actor||prior.payload_digest!==digest)throw fail('SCAN_REQUEST_CONFLICT','This scan identifier belongs to a different scan.');return receipt(c,prior,visitor,true)}
    await closeAttendanceAtCutoff(c,now)
    if(visitor.lastUsedAt&&now.getTime()-localTimestamp(visitor.lastUsedAt)<30000)throw fail('ATTENDANCE_SCAN_COOLDOWN','This QR was just scanned. Wait 30 seconds before scanning again.')
    const open=(await rows(c,'SELECT log_id,reason_for_visit FROM attendance_logs WHERE user_id=? AND time_out IS NULL ORDER BY log_id DESC LIMIT 1 FOR UPDATE',[visitor.userId]))[0]
    const action=open?'Exit':'Entry';if(b.expected_visit_id!==undefined&&Number(open?.log_id??0)!==Number(b.expected_visit_id??0))throw fail('ATTENDANCE_SCAN_CHANGED','The visit changed since scanning. Scan again.');if(b.expected_action&&b.expected_action!==action)throw fail('ATTENDANCE_SCAN_CHANGED','The visit changed since scanning. Scan again.')
    const state=await libraryState(c,now);let logId:number
    if(open){logId=Number(open.log_id);await c.execute("UPDATE attendance_logs SET time_out=(?::timestamptz AT TIME ZONE 'Asia/Manila')::time,checked_out_at=(?::timestamptz AT TIME ZONE 'Asia/Manila'),checkout_source='Scan',checked_out_by_user_id=(SELECT user_id FROM accounts WHERE account_id=?) WHERE log_id=?",[now,now,actor,logId])}
    else {
     const purpose=visitor.purpose??String(b.purpose??'');if(!attendancePurposes.includes(purpose as any))throw fail('ATTENDANCE_PURPOSE_REQUIRED','Choose the purpose to record entry.',422)
     if(!state.entryOpen)throw fail('ATTENDANCE_ENTRY_CLOSED',state.state==='Needs configuration'?'The Librarian must configure attendance policy first.':'Entry is closed for operating hours or pre-closing checkout.')
     const isPrinting=['Printing','Photocopy'].includes(purpose),isBorrowing=purpose==='Book Borrowing'
     if(!(isPrinting?state.allowPrinting:isBorrowing?state.allowBorrowing:state.allowWalkIns))throw fail('ATTENDANCE_EVENT_RESTRICTED','This service is restricted during the scheduled event.')
     const seat=!state.policy.servicePurposes.includes(purpose);if(seat&&state.current>=state.capacity)throw fail('LIBRARY_AT_CAPACITY','All available library seats are occupied.')
     const[r]=await c.execute<any>(`INSERT INTO attendance_logs(user_id,attendance_date,time_in,checked_in_at,reason_for_visit,qr_reference,qr_credential_id,scan_method,checked_in_by_user_id,entry_request_id,seat_visit) VALUES (?,?::date,(?::timestamptz AT TIME ZONE 'Asia/Manila')::time,(?::timestamptz AT TIME ZONE 'Asia/Manila'),?,?,?,'Permanent QR',(SELECT user_id FROM accounts WHERE account_id=?),?,?)`,[visitor.userId,manilaDate(now),now,now,purpose,visitor.publicId,visitor.credentialId,actor,request,seat]);logId=Number(r.insertId)
    }
    await c.execute(`INSERT INTO notifications(user_id,message_title,message_body,trigger_type,source_type,source_id,action_path,priority,dedupe_key,delivered_at) VALUES (?,?,?,'Attendance','Attendance',?,?,'Normal',?,NOW()) ON CONFLICT (user_id,dedupe_key) DO NOTHING`,[visitor.userId,action==='Entry'?'Library check-in':'Library check-out',action==='Entry'?'Your library entry was recorded.':'Your library exit was recorded.',logId,visitor.role==='Faculty'?'/faculty/attendance':visitor.role==='Student'?'/student/attendance':'/staff/attendance',`attendance:${action.toLowerCase()}:${logId}`])
    await notifyStaffRolesSafe(c, {
      key: `attendance:${action.toLowerCase()}:${logId}`,
      title: action === 'Entry' ? 'Visitor checked in' : 'Visitor checked out',
      body: action === 'Entry' ? `Library entry recorded (${visitor.purpose ?? String(b.purpose ?? 'Visit')}).` : 'Library exit recorded.',
      type: 'Attendance',
      sourceType: 'Attendance',
      sourceId: logId,
      personUserId: visitor.userId,
      librarianPath: '/librarian/attendance',
      staffPath: '/staff/attendance',
      priority: 'Normal',
    })
    await c.execute("UPDATE attendance_qr_credentials SET last_used_at=(?::timestamptz AT TIME ZONE 'Asia/Manila'),updated_at=NOW() WHERE credential_id=?",[now,visitor.credentialId])
    await c.execute('INSERT INTO attendance_scan_receipts(request_id,user_id,actor_account_id,credential_id,payload_digest,log_id,action) VALUES (?,?,?,?,?,?,?)',[request,visitor.userId,actor,visitor.credentialId,digest,logId,action])
    return receipt(c,{log_id:logId,action} as RowDataPacket,visitor,false)
 }
 return {
  state:()=>libraryState(pool,clock()),
  recordConfirmedScan: (c:PoolConnection,actor:number,b:{purpose:string;expected_action:string;expected_visit_id:number|null},visitor:Awaited<ReturnType<typeof validateAttendanceCredential>>,request:string,digest:string)=>record(c,actor,b,visitor,request,digest,clock()),
  async events(){
    const now=clock()
    await completeExpiredEvents(pool,now)
    const list=await rows(pool,"SELECT * FROM library_operational_events ORDER BY starts_at DESC,event_id DESC LIMIT 100")
    return list.map(ev=>ev.lifecycle_status==='Active'&&new Date(String(ev.ends_at)).getTime()<=now.getTime()?{...ev,lifecycle_status:'Completed'}:ev)
  },
  async purposes(){return listAttendancePurposes(pool)},
  async savePurpose(actor:number,purposeId:number|null,body:unknown){
    const b=(body&&typeof body==='object'?body:{}) as Record<string,unknown>
    const name=String(b.name??'').trim().replace(/\s+/g,' ')
    const serviceKind=String(b.serviceKind??'General')
    const countsSeat=b.countsSeat===undefined?serviceKind!=='Printing':Boolean(b.countsSeat)
    const isActive=b.isActive===undefined?true:Boolean(b.isActive)
    if(!name||name.length>80)throw fail('ATTENDANCE_PURPOSE_INVALID','Enter a purpose name up to 80 characters.',422)
    if(!['General','Borrowing','Printing'].includes(serviceKind))throw fail('ATTENDANCE_PURPOSE_INVALID','Choose a valid service type (General, Borrowing, or Printing).',422)
    return transaction(async c=>{
      await requireLibraryActor(c,actor,'library.manage')
      if(purposeId){
        const [r]=await c.execute<any>('UPDATE attendance_purposes SET name=?,counts_seat=?,service_kind=?,is_active=?,updated_at=NOW() WHERE purpose_id=?',[name,countsSeat,serviceKind,isActive,purposeId])
        if(!r.affectedRows)throw fail('ATTENDANCE_PURPOSE_NOT_FOUND','Attendance purpose not found.',404)
      }else{
        await c.execute('INSERT INTO attendance_purposes(name,counts_seat,service_kind,is_active) VALUES (?,?,?,?)',[name,countsSeat,serviceKind,isActive])
      }
      return listAttendancePurposes(c)
    })
  },
  async configure(actor:number,body:unknown){const input=parseAttendancePolicy(body);return transaction(async c=>{await requireLibraryActor(c,actor,'library.manage');await rows(c,'SELECT settings_id FROM library_profile_settings WHERE settings_id=1 FOR UPDATE');const [r]=await c.execute<any>('UPDATE attendance_operation_settings SET service_purposes=?::jsonb,preclosing_minutes=?,configured=TRUE,row_version=row_version+1,updated_by=?,updated_at=NOW() WHERE settings_id=1 AND row_version=?',[JSON.stringify(input.purposes),input.minutes,actor,input.version]);if(!r.affectedRows)throw fail('ATTENDANCE_POLICY_STALE','The policy changed. Refresh before saving.');return libraryState(c,clock())})},
  async saveEvent(actor:number,eventId:number|null,body:unknown){const now=clock(),b=parseOperationalEvent(body,{isNew:!eventId,now});return transaction(async c=>{await requireLibraryActor(c,actor,'library.manage');await rows(c,'SELECT settings_id FROM library_profile_settings WHERE settings_id=1 FOR UPDATE');await completeExpiredEvents(c,now);try{const activeTerm=(await rows(c,"SELECT scheduled_end_at FROM enrollment_semesters WHERE started_at IS NOT NULL AND ended_at IS NULL ORDER BY semester_id DESC LIMIT 1"))[0];if(activeTerm?.scheduled_end_at&&b.end.getTime()>new Date(String(activeTerm.scheduled_end_at)).getTime()){throw fail('EVENT_OUTSIDE_SEMESTER','Scheduled events must end within the active semester period.',422)}}catch(err){if(err instanceof HttpError)throw err}if(eventId){const[r]=await c.execute<any>(`UPDATE library_operational_events SET title=?,event_kind=?,space_name=?,starts_at=?,ends_at=?,seat_capacity=?,allow_walk_ins=?,allow_borrowing=?,allow_printing=?,updated_by=?,row_version=row_version+1,updated_at=NOW() WHERE event_id=? AND row_version=? AND lifecycle_status='Active'`,[b.title,b.kind,b.space,b.start,b.end,b.capacity,b.allowWalkIns,b.allowBorrowing,b.allowPrinting,actor,eventId,b.version]);if(!r.affectedRows)throw fail('EVENT_STALE','The event changed. Refresh before saving.')}else await c.execute(`INSERT INTO library_operational_events(title,event_kind,space_name,starts_at,ends_at,seat_capacity,allow_walk_ins,allow_borrowing,allow_printing,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)`,[b.title,b.kind,b.space,b.start,b.end,b.capacity,b.allowWalkIns,b.allowBorrowing,b.allowPrinting,actor]);return libraryState(c,clock())})},
  async endEventEarly(actor:number,eventId:number,version:number){const now=clock();return transaction(async c=>{await requireLibraryActor(c,actor,'library.manage');await rows(c,'SELECT settings_id FROM library_profile_settings WHERE settings_id=1 FOR UPDATE');const[r]=await c.execute<any>("UPDATE library_operational_events SET ends_at=LEAST(ends_at,?),lifecycle_status='Completed',row_version=row_version+1,updated_by=?,updated_at=NOW() WHERE event_id=? AND row_version=? AND lifecycle_status='Active'",[now,actor,eventId,version]);if(!r.affectedRows)throw fail('EVENT_STALE','The event changed or already ended. Refresh before ending.');return libraryState(c,clock())})},
  async extendEvent(actor:number,eventId:number,minutesValue:unknown,version:number){const minutes=Number(minutesValue);if(!Number.isSafeInteger(minutes)||minutes<5||minutes>480)throw fail('EVENT_EXTENSION_INVALID','Extend an event by 5 to 480 minutes.',422);return transaction(async c=>{await requireLibraryActor(c,actor,'library.manage');await rows(c,'SELECT settings_id FROM library_profile_settings WHERE settings_id=1 FOR UPDATE');const[r]=await c.execute<any>("UPDATE library_operational_events SET ends_at=ends_at+(? * INTERVAL '1 minute'),row_version=row_version+1,updated_by=?,updated_at=NOW() WHERE event_id=? AND row_version=? AND lifecycle_status='Active'",[minutes,actor,eventId,version]);if(!r.affectedRows)throw fail('EVENT_STALE','The event changed or already ended. Refresh before extending.');return libraryState(c,clock())})},
  async cancelEvent(actor:number,eventId:number,version:number){return transaction(async c=>{await requireLibraryActor(c,actor,'library.manage');await rows(c,'SELECT settings_id FROM library_profile_settings WHERE settings_id=1 FOR UPDATE');const[r]=await c.execute<any>("UPDATE library_operational_events SET lifecycle_status='Cancelled',row_version=row_version+1,updated_by=?,updated_at=NOW() WHERE event_id=? AND row_version=? AND lifecycle_status='Active'",[actor,eventId,version]);if(!r.affectedRows)throw fail('EVENT_STALE','The event changed. Refresh before cancelling.');return libraryState(c,clock())})},
  async resolve(actor:number,body:unknown){const b=(body??{}) as any;return transaction(async c=>{await requireLibraryActor(c,actor,'desk.operate');await rows(c,'SELECT settings_id FROM library_profile_settings WHERE settings_id=1 FOR UPDATE');const visitor=await validateAttendanceCredential(c,b.qr_payload,false,clock());await closeAttendanceAtCutoff(c,clock());const open=(await rows(c,'SELECT log_id,attendance_date,time_in,reason_for_visit FROM attendance_logs WHERE user_id=? AND time_out IS NULL ORDER BY log_id DESC LIMIT 1',[visitor.userId]))[0]??null;return {visitor,openVisit:open,nextAction:open?'Exit':'Entry',purpose:visitor.purpose,occupancy:await libraryState(c,clock())}})},
  async scan(actor:number,body:unknown){const b=(body??{}) as any,request=String(b.request_id??''),payload=String(b.qr_payload??'').trim();if(!/^[A-Za-z0-9_-]{16,64}$/.test(request))throw fail('ATTENDANCE_REQUEST_ID_INVALID','A valid scan request ID is required.',422)
   return transaction(async c=>{
    await requireLibraryActor(c,actor,'desk.operate')
    await rows(c,'SELECT settings_id FROM library_profile_settings WHERE settings_id=1 FOR UPDATE')
    const now=clock(),visitor=await validateAttendanceCredential(c,payload,true,now),digest=createHash('sha256').update(payload).digest('hex')
    return record(c,actor,b,visitor,request,digest,now)
   })
  },
  async autoCheckout(){return transaction(async c=>{await rows(c,'SELECT settings_id FROM library_profile_settings WHERE settings_id=1 FOR UPDATE');return closeAttendanceAtCutoff(c,clock())})},
 }
}
export const attendanceOperations=createAttendanceOperations()
