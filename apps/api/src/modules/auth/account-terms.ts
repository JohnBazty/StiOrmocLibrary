import type { Pool, PoolConnection, RowDataPacket } from '../../config/db.js'
import { db } from '../../config/db.js'
import { HttpError } from '../../core/http-error.ts'

type Query = Pick<Pool,'execute'> | Pick<PoolConnection,'execute'>
const unavailable = () => new HttpError(503,'TERMS_NOT_READY','Library terms are not ready. Contact the library.')
const policySql = `SELECT p.*,v.version,v.title,v.content,v.content_sha256,v.approved_at,
  to_regclass('public.account_terms_acknowledgments') IS NOT NULL AS acknowledgments_ready
  FROM account_terms_policy p LEFT JOIN account_terms_versions v ON v.version=p.current_version WHERE p.policy_id=1`
const migrationMissing = (error:unknown) => (error as {code?:string})?.code==='42P01'
function configuration(row?:RowDataPacket) {
  const implementationReady=Boolean(row?.acknowledgments_ready)
  const ready=Boolean(row?.version && row.content && row.content_sha256 && row.approved_at)
  if(row?.enabled && !implementationReady)throw unavailable()
  if(row?.enabled && !ready)throw new HttpError(503,'TERMS_NOT_CONFIGURED','Approved library terms must be configured before continuing.')
  return {implementationReady,approvedContentReady:ready,enforcementEnabled:row?.enabled===true,termsApprovalRequired:!ready,
    terms:ready?{version:String(row!.version),title:String(row!.title),content:String(row!.content),contentHash:String(row!.content_sha256),
      approvedAt:new Date(row!.approved_at).toISOString(),timing:'after_activation_before_portal_access' as const}:null}
}

export function createAccountTermsService(database:Pool=db) {
  async function policy(q:Query,lock=false) {
    const [rows]=await q.execute<RowDataPacket[]>(`${policySql}${lock?' FOR SHARE OF p':''}`)
    if(!rows[0])throw unavailable()
    return rows[0]
  }
  async function ownStatus(q:Query,accountId:number,row:RowDataPacket) {
    const config=configuration(row)
    const [accounts]=await q.execute<RowDataPacket[]>('SELECT role,account_status FROM accounts WHERE account_id=?',[accountId])
    const account=accounts[0]
    if(!account || account.account_status!=='Active')throw new HttpError(403,'ACCOUNT_ACCESS_REVOKED','Your account access changed. Sign in again.')
    const subject=['Student','Faculty'].includes(account.role)
    const existing=accountId<=Number(row.grandfathered_through)
    const [ack]=config.terms?await q.execute<RowDataPacket[]>('SELECT acknowledged_at FROM account_terms_acknowledgments WHERE account_id=? AND terms_version=? AND content_sha256=?',
      [accountId,config.terms.version,config.terms.contentHash]):[[]]
    const acknowledgedAt=ack[0]?.acknowledged_at?new Date(ack[0].acknowledged_at).toISOString():null
    return {...config,acknowledgmentRequired:config.enforcementEnabled&&subject&&!existing&&!acknowledgedAt,accepted:Boolean(acknowledgedAt),acknowledgedAt,
      exemptReason:!subject?'role_not_subject':existing?'existing_account':null}
  }
  return {
    async configuration() {
      try{return configuration(await policy(database))}
      catch(error){if(migrationMissing(error))return configuration();throw error}
    },
    async status(accountId:number) {
      let row:RowDataPacket
      try{row=await policy(database)}
      catch(error){if(migrationMissing(error))return {...configuration(),acknowledgmentRequired:false,accepted:false,acknowledgedAt:null,exemptReason:null};throw error}
      try{return await ownStatus(database,accountId,row)}
      catch(error){if(migrationMissing(error))throw unavailable();throw error}
    },
    async acknowledge(accountId:number,body:unknown) {
      const input=body&&typeof body==='object'?body as Record<string,unknown>:{}
      if(input.accepted!==true)throw new HttpError(422,'TERMS_ACCEPTANCE_REQUIRED','Read and acknowledge the library terms to continue.')
      const q=await database.getConnection()
      try {
        await q.beginTransaction()
        const row=await policy(q,true),state=await ownStatus(q,accountId,row)
        if(state.exemptReason==='role_not_subject')throw new HttpError(403,'JWT_ROLE_FORBIDDEN','Only Student and Faculty accounts acknowledge these terms.')
        if(!state.terms)throw new HttpError(503,'TERMS_NOT_CONFIGURED','Approved library terms have not been published yet.')
        if(input.terms_version!==state.terms.version || (input.terms_content_hash!==undefined && input.terms_content_hash!==state.terms.contentHash))
          throw new HttpError(409,'TERMS_VERSION_CHANGED','Library terms changed. Read the current version before acknowledging.')
        await q.execute(`INSERT INTO account_terms_acknowledgments(account_id,terms_version,content_sha256) VALUES(?,?,?) ON CONFLICT(account_id,terms_version) DO NOTHING`,
          [accountId,state.terms.version,state.terms.contentHash])
        const result=await ownStatus(q,accountId,row)
        await q.commit();return result
      }catch(error){await q.rollback();if(migrationMissing(error))throw unavailable();throw error}finally{q.release()}
    },
  }
}
export const accountTermsService=createAccountTermsService()
