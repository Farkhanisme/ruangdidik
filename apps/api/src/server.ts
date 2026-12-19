import { Pool } from 'pg';
import { Redis } from 'ioredis';
import { buildApp } from './app.js';
import { registerAcademicRoutes } from './academic/routes.js';
import { registerAuthRoutes } from './auth/routes.js';
import { parseDeviceSecretKey } from './attendance/crypto.js';
import { runAbsentJob } from './attendance/absent-job.js';
import { registerAttendanceCorrectionRoutes } from './attendance/corrections-routes.js';
import { registerAttendanceIotRoutes } from './attendance/iot-routes.js';
import { registerAttendanceReportRoutes } from './attendance/report-routes.js';
import { registerAttendanceRoutes } from './attendance/routes.js';
import { registerAttendanceSettingsRoutes } from './attendance/settings-routes.js';
import { env } from './config.js';
import { appDatabaseUrl } from './db.js';
import { registerUserRoutes } from './identity/routes.js';
import { createCan } from './rbac/can.js';
import { registerPlatformRbacRoutes } from './rbac/platform-routes.js';
import { registerRbacRoutes } from './rbac/routes.js';
import { cloudflareAccess } from './platform/access.js';
import { registerPlatformRoutes } from './platform/routes.js';
import { registerExamRoutes } from './exams/routes.js';
import { registerFinanceRoutes } from './finance/routes.js';
import { registerPaymentRoutes } from './finance/payments.js';
import { registerReportRoutes } from './finance/reports.js';
import { registerExpenseRoutes } from './finance/expenses.js';
import { registerCustodyRoutes } from './finance/custody.js';
import { registerLoanRoutes } from './finance/loans.js';
import { registerPeriodRoutes } from './finance/periods.js';
import { registerMediaRoutes } from './media/routes.js';
import { registerParticipantRoutes } from './participant/routes.js';
import { registerStudentRoutes } from './students/routes.js';

const db = new Pool({
  connectionString: appDatabaseUrl(env.DATABASE_URL, env.APP_RW_PASSWORD),
  max: 20,
});
const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });

const app = buildApp({ db, redis });

// Rute platform fail closed: hanya aktif bila Cloudflare Access dikonfigurasi,
// dan setiap request tetap diverifikasi JWT Access-nya di origin.
const access =
  env.CF_ACCESS_TEAM_DOMAIN && env.CF_ACCESS_AUD
    ? cloudflareAccess({
        teamDomain: env.CF_ACCESS_TEAM_DOMAIN,
        audience: env.CF_ACCESS_AUD.split(',')
          .map((aud) => aud.trim())
          .filter(Boolean),
      })
    : null;
if (!access) app.log.warn('rute platform nonaktif: CF_ACCESS_TEAM_DOMAIN/CF_ACCESS_AUD kosong');

registerAuthRoutes(app, {
  pool: db,
  redis,
  secret: env.AUTH_SECRET,
  ...(access ? { platform: { access } } : {}),
});
const can = createCan({ pool: db });
if (access) {
  registerPlatformRoutes(app, { pool: db, secret: env.AUTH_SECRET, access });
  registerPlatformRbacRoutes(app, { pool: db, secret: env.AUTH_SECRET, access, can });
}

// Satu instance `can` dipakai bersama agar invalidasi cache berlaku menyeluruh.
registerUserRoutes(app, { pool: db, secret: env.AUTH_SECRET, can });
registerRbacRoutes(app, { pool: db, secret: env.AUTH_SECRET, can });
registerAcademicRoutes(app, { pool: db, secret: env.AUTH_SECRET, can });
registerStudentRoutes(app, { pool: db, secret: env.AUTH_SECRET, can });
const deviceSecretKey = parseDeviceSecretKey(env.ATTENDANCE_SECRET_KEY);
registerAttendanceRoutes(app, {
  pool: db,
  secret: env.AUTH_SECRET,
  can,
  deviceSecretKey,
});
registerAttendanceIotRoutes(app, { pool: db, deviceSecretKey });
registerAttendanceSettingsRoutes(app, { pool: db, secret: env.AUTH_SECRET, can });
registerAttendanceCorrectionRoutes(app, { pool: db, secret: env.AUTH_SECRET, can });
registerAttendanceReportRoutes(app, { pool: db, secret: env.AUTH_SECRET, can });
registerMediaRoutes(app, {
  pool: db,
  secret: env.AUTH_SECRET,
  can,
  mediaRoot: env.MEDIA_ROOT,
});
registerExamRoutes(app, { pool: db, secret: env.AUTH_SECRET, can });
registerParticipantRoutes(app, { pool: db, secret: env.AUTH_SECRET });
registerFinanceRoutes(app, { pool: db, secret: env.AUTH_SECRET, can });
registerPaymentRoutes(app, { pool: db, secret: env.AUTH_SECRET, can });
registerReportRoutes(app, { pool: db, secret: env.AUTH_SECRET, can });
registerExpenseRoutes(app, { pool: db, secret: env.AUTH_SECRET, can });
registerCustodyRoutes(app, { pool: db, secret: env.AUTH_SECRET, can });
registerLoanRoutes(app, { pool: db, secret: env.AUTH_SECRET, can });
registerPeriodRoutes(app, { pool: db, secret: env.AUTH_SECRET, can });

const ABSENT_JOB_INTERVAL_MS = 5 * 60_000;
const runAbsentScheduled = () => {
  void runAbsentJob(db)
    .then((summary) => {
      if (summary.inserted > 0) {
        app.log.info(
          { inserted: summary.inserted, schools: summary.schools },
          'attendance absent job selesai',
        );
      }
    })
    .catch((error) => {
      app.log.error({ err: error }, 'attendance absent job gagal');
    });
};
runAbsentScheduled();
const absentJobTimer = setInterval(runAbsentScheduled, ABSENT_JOB_INTERVAL_MS);
absentJobTimer.unref();

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, 'shutting down');
  clearInterval(absentJobTimer);
  await app.close();
  await db.end();
  redis.disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: env.HOST, port: env.PORT });
