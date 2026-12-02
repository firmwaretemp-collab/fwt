require('dotenv').config();
const cron = require('node-cron');
const { processDueUpdates } = require('../services/workOrderEmailUpdateQueue');

const run = async () => {
  try {
    const result = await processDueUpdates({ limit: 20 });
    if (!result.skipped && result.processed > 0) {
      console.log('[WO EMAIL QUEUE] Processed due jobs', result);
    }
  } catch (error) {
    console.error('[WO EMAIL QUEUE] Poll failed', error.message);
  }
};

// Jobs are delayed/coalesced for five minutes; poll each minute for prompt delivery.
run();
cron.schedule('* * * * *', run);
console.log('[WO EMAIL QUEUE] Worker started (polling every minute)');
