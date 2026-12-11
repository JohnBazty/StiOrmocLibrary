import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { accountTermsService } from './account-terms.ts'
import { authenticateJwt,ensureActiveJwtAccount,requireJwtCsrf,requireJwtRoles } from './jwt-auth.middleware.ts'

export function createAccountTermsRouter(service=accountTermsService,guard=ensureActiveJwtAccount) {
  const router=Router()
  router.use(authenticateJwt,guard)
  router.use((_request,response,next)=>{response.set('Cache-Control','private, no-store');next()})
  router.get('/',async(_request,response,next)=>{
    try{response.json({success:true,data:await service.status(response.locals.authenticatedUser.accountId)})}catch(error){next(error)}
  })
  router.post(['/accept','/acknowledge'],requireJwtRoles('Student','Faculty'),requireJwtCsrf,
    rateLimit({windowMs:15*60_000,limit:20,standardHeaders:'draft-8',legacyHeaders:false,keyGenerator:(_request,response)=>String(response.locals.authenticatedUser.accountId)}),
    async(request,response,next)=>{
      try{response.json({success:true,data:await service.acknowledge(response.locals.authenticatedUser.accountId,request.body)})}catch(error){next(error)}
    })
  return router
}
export const accountTermsRouter=createAccountTermsRouter()
