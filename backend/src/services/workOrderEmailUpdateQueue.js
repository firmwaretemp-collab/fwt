const workOrderRepository = require('../repositories/workOrderRepository');
const classificationEmailService = require('./classificationEmailService');

let running = false;

const processDueUpdates = async ({ limit = 20 } = {}) => {
  if (running) return { skipped: true, processed: 0 };
  running = true;
  let processed = 0;
  try {
    const jobs = await workOrderRepository.claimDueEmailUpdates(limit);
    for (const job of jobs) {
      try {
        const sent = await classificationEmailService.sendClassificationComplete(job.work_order_id);
        if (sent) {
          await workOrderRepository.markEmailUpdateSent(job.work_order_id, job.generation);
        } else {
          await workOrderRepository.deferEmailUpdate(
            job.work_order_id,
            5,
            'Work order is not ready for update email; retry after classification/review or required metadata is complete'
          );
        }
      } catch (error) {
        await workOrderRepository.retryEmailUpdate(job.work_order_id, job.attempts, error.message);
        console.error('[WO EMAIL QUEUE] Delivery failed; retry scheduled', {
          workOrderId: job.work_order_id,
          attempt: job.attempts,
          error: error.message,
        });
      }
      processed += 1;
    }
    return { skipped: false, processed };
  } finally {
    running = false;
  }
};

module.exports = { processDueUpdates };
