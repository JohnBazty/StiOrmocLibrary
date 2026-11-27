import { Router } from 'express'
import { attendanceController } from './attendance.controller.ts'
export const attendanceRouter=Router()
attendanceRouter.use((request,response,next)=>{
  const rawRole = String(response.locals.authenticatedUser?.role ?? '')
  const role = rawRole === 'Library Staff' ? 'Staff' : rawRole
  if (role === 'Librarian') return next()
  if (role === 'Staff') {
    const allowed=(request.method==='GET'&&['/logs','/summary','/state','/events','/capacity','/purposes'].includes(request.path))
      ||(request.method==='POST'&&['/scan','/scan/resolve','/scan/check-in','/scan/check-out'].includes(request.path))
    return allowed?next():response.status(403).json({success:false,code:'STAFF_ATTENDANCE_FORBIDDEN',message:'Staff may use attendance scans and view attendance records only.'})
  }
  return response.status(403).json({success:false,code:'FORBIDDEN',message:'You do not have permission to access attendance administration.'})
})
attendanceRouter.get('/academic-terms',attendanceController.terms)
attendanceRouter.get('/summary',attendanceController.summary)
attendanceRouter.get('/analytics',attendanceController.analytics)
attendanceRouter.get('/logs',attendanceController.logs)
attendanceRouter.get('/report.pdf',attendanceController.pdf)
attendanceRouter.get('/capacity',attendanceController.capacity)
attendanceRouter.get('/state',attendanceController.state)
attendanceRouter.get('/events',attendanceController.events)
attendanceRouter.get('/purposes',attendanceController.purposes)
attendanceRouter.post('/purposes',attendanceController.savePurpose)
attendanceRouter.patch('/purposes/:id',attendanceController.savePurpose)
attendanceRouter.patch('/policy',attendanceController.policy)
attendanceRouter.post('/events',attendanceController.saveEvent)
attendanceRouter.patch('/events/:id',attendanceController.saveEvent)
attendanceRouter.post('/events/:id/end-early',attendanceController.endEventEarly)
attendanceRouter.patch('/events/:id/extend',attendanceController.extendEvent)
attendanceRouter.post('/events/:id/cancel',attendanceController.cancelEvent)
attendanceRouter.post('/scan',attendanceController.scan)
attendanceRouter.patch('/capacity',attendanceController.updateCapacity)
attendanceRouter.post('/scan/resolve',attendanceController.resolve)
attendanceRouter.post('/scan/check-in',attendanceController.checkIn)
attendanceRouter.post('/scan/check-out',attendanceController.checkOut)
export const adminAttendanceV1Router=attendanceRouter

export const userAttendanceV1Router=Router()
userAttendanceV1Router.get('/pass',attendanceController.myPass)
userAttendanceV1Router.get('/pass.png',attendanceController.passPng)
