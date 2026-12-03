require('dotenv').config();
const cron = require('node-cron');
const { processDueUpdates } = require('../services/workOrderEmailUpdateQueue');

const run = async () => {
  try {
    const result = await processDueUpdates({ limit: 10 });
    if (!result.skipped && result.claimed > 0) {
      console.log('[WO EMAIL QUEUE] poll completed', {
        at: new Date().toISOString(),
        localTime: new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
        runId: result.runId,
        claimed: result.claimed,
        processed: result.processed,
      });
    }
  } catch (error) {
    console.error('[WO EMAIL QUEUE] poll failed', {
      at: new Date().toISOString(),
      pid: process.pid,
      error: error.message,
    });
  }
};

// Poll each minute; queued jobs are made due by the repository's enqueue delay.
run();
cron.schedule('* * * * *', run);
console.log('[WO EMAIL QUEUE] worker started', {
  at: new Date().toISOString(),
  localTime: new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
  pid: process.pid,
  pollInterval: '1 minute',
});
