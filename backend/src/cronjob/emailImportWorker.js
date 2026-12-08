require('dotenv').config();
const cron = require('node-cron');
const { importFromGmail } = require('../services/emailImportService');

let running = false;

const formatWib = (value) => value
  ? `${new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      dateStyle: 'short',
      timeStyle: 'medium',
      hour12: false,
    }).format(new Date(value))} WIB`
  : null;

const runImport = async (source = 'cron') => {
  if (running) {
    console.warn('[GMAIL IMPORT] local run skipped: previous run still active', {
      source,
      pid: process.pid,
    });
    return;
  }

  running = true;
  const startedAt = new Date().toISOString();
  try {
    const result = await importFromGmail({ max: 20, source });
    if (result.limited) {
      console.log('[GMAIL IMPORT] run skipped by global limiter', {
        source,
        pid: process.pid,
        reason: result.reason,
        retryAfterSeconds: result.retry_after_seconds,
        lastStartedAt: formatWib(result.last_started_at),
      });
      return;
    }

    console.log('[GMAIL IMPORT] run completed', {
      source,
      pid: process.pid,
      startedAt,
      scanned: result.scanned,
      imported: result.imported_count,
      skipped: result.skipped_count,
      failed: result.failed_count,
    });
  } catch (error) {
    console.error('[GMAIL IMPORT] run failed', {
      source,
      pid: process.pid,
      startedAt,
      message: error.message,
    });
  } finally {
    running = false;
  }
};

// One startup check plus one scheduled import every five minutes; PostgreSQL enforces global cooldown.
runImport('startup');
cron.schedule('*/2 * * * *', () => runImport('cron'));
console.log('[GMAIL IMPORT] worker started', {
  at: new Date().toISOString(),
  pid: process.pid,
  schedule: 'every 5 minutes',
  maxMessagesPerRun: 20,
  globalCooldownMinutes: 5,
});
