require('dotenv').config();
const { processDueUpdates } = require('../services/workOrderEmailUpdateQueue');

const ACTIVE_POLL_MS = 5_000;
const IDLE_POLL_MS = 60_000;
const MAX_ERROR_BACKOFF_MS = 60_000;

let timer;
let consecutiveErrors = 0;

const delayUntilNextPoll = (nextAvailableAt) => {
  if (!nextAvailableAt) return IDLE_POLL_MS;

  const untilDue = new Date(nextAvailableAt).getTime() - Date.now();
  if (untilDue <= 0) return ACTIVE_POLL_MS;

  return Math.min(IDLE_POLL_MS, Math.max(ACTIVE_POLL_MS, untilDue));
};

const run = async () => {
  let delayMs = IDLE_POLL_MS;

  try {
    const result = await processDueUpdates({ limit: 10 });

    if (result.skipped) {
      delayMs = ACTIVE_POLL_MS;
    } else {
      consecutiveErrors = 0;
      delayMs = delayUntilNextPoll(result.nextAvailableAt);

      if (result.claimed > 0) {
        console.log('[WO EMAIL QUEUE] poll completed', {
          at: new Date().toISOString(),
          runId: result.runId,
          claimed: result.claimed,
          processed: result.processed,
          nextAvailableAt: result.nextAvailableAt,
          nextPollInMs: delayMs,
        });
      }
    }
  } catch (error) {
    consecutiveErrors += 1;
    delayMs = Math.min(
      MAX_ERROR_BACKOFF_MS,
      ACTIVE_POLL_MS * (2 ** (consecutiveErrors - 1))
    );
    console.error('[WO EMAIL QUEUE] poll failed', {
      at: new Date().toISOString(),
      pid: process.pid,
      error: error.message,
      nextPollInMs: delayMs,
    });
  } finally {
    timer = setTimeout(run, delayMs);
  }
};

console.log('[WO EMAIL QUEUE] adaptive worker started', {
  at: new Date().toISOString(),
  pid: process.pid,
  activePollMs: ACTIVE_POLL_MS,
  idlePollMs: IDLE_POLL_MS,
  globalSendLimit: '5 emails per rolling 60 seconds',
});

run();


// require('dotenv').config();
// const cron = require('node-cron');
// const { processDueUpdates } = require('../services/workOrderEmailUpdateQueue');

// const run = async () => {
//   try {
//     const result = await processDueUpdates({ limit: 10 });
//     if (!result.skipped && result.claimed > 0) {
//       console.log('[WO EMAIL QUEUE] poll completed', {
//         at: new Date().toISOString(),
//         localTime: new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
//         runId: result.runId,
//         claimed: result.claimed,
//         processed: result.processed,
//       });
//     }
//   } catch (error) {
//     console.error('[WO EMAIL QUEUE] poll failed', {
//       at: new Date().toISOString(),
//       pid: process.pid,
//       error: error.message,
//     });
//   }
// };

// // Poll every five seconds so globally rate-limited jobs can use their next slot promptly.
// run();
// cron.schedule('*/5 * * * * *', run);
// console.log('[WO EMAIL QUEUE] worker started', {
//   at: new Date().toISOString(),
//   localTime: new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
//   pid: process.pid,
//   pollInterval: '5 seconds',
//   globalSendLimit: '5 emails per rolling 60 seconds',
// });
