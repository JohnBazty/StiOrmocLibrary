import { HttpError } from '../../core/http-error.ts'
import { centavos, paymentId } from '../payments/payments.validation.ts'
import { parseGcashReference } from '../payments/gcash-reference.ts'

export function printBalance(assessed:unknown,paid:unknown):bigint {
  const total=centavos(assessed),received=Number(paid)===0?0n:centavos(paid)
  if(received>total)throw new HttpError(409,'PRINT_BALANCE_REVIEW_REQUIRED','This balance needs library review before another payment.')
  return total-received
}

export function parsePrintCash(body:Record<string,unknown>,balance:bigint) {
  const amount=centavos(body.amount_paid),requestKey=paymentId(body.request_key)
  if(amount>balance)throw new HttpError(409,'PRINT_PAYMENT_AMOUNT_INVALID','The payment amount cannot exceed the remaining balance. Refresh the bill.')
  const notes=String(body.notes??'').trim()
  if(notes.length>255)throw new HttpError(422,'PRINT_PAYMENT_NOTES_INVALID','Keep the payment note within 255 characters.')
  const rawMethod=body.payment_method??body.paymentMethod??'Cash'
  if(rawMethod!=='Cash'&&rawMethod!=='GCash')throw new HttpError(422,'PRINT_PAYMENT_METHOD_INVALID','Select Cash or GCash as the payment method.')
  const paymentMethod=rawMethod as 'Cash'|'GCash'
  const gcashReference=paymentMethod==='GCash'?parseGcashReference(body.gcash_reference??body.gcashReference):null
  return {amount,requestKey,notes:notes||null,paymentMethod,gcashReference}
}
