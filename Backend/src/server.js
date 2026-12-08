import app from './app.js'
import { env } from './config/env.js'
import { connectDatabase } from './config/db.js'
import { expireDueReservations } from './services/reservationService.js'

try {
  await connectDatabase()
  const server = app.listen(env.port, () => console.info(`Library API listening on port ${env.port}.`))
  const sweepExpiredReservations = () => expireDueReservations()
    .catch((error) => console.error('Unable to process expired reservations.', error))
  const reservationSweep = setInterval(sweepExpiredReservations, 60_000)
  reservationSweep.unref()
  sweepExpiredReservations()
  const shutdown = async (signal) => {
    console.info(`${signal} received; closing HTTP server.`)
    clearInterval(reservationSweep)
    server.close(async () => {
      const mongoose = await import('mongoose')
      await mongoose.default.disconnect()
      process.exit(0)
    })
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
} catch (error) {
  console.error('Unable to start Library API.', error)
  process.exitCode = 1
}
