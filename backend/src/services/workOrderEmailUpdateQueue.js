const workOrderRepository = require('../repositories/workOrderRepository');
const classificationEmailService = require('./classificationEmailService');

let running = false;

const processDueUpdates = async ({ limit = 20 } = {}) => {
  const runId = `${process.pid}-${Date.now()}`;
  if (running) {
    console.warn('[WO EMAIL QUEUE] poll skipped: another poll is still running', { runId, pid: process.pid });
    return { skipped: true, processed: 0 };
  }
  running = true;
  let processed = 0;
  try {
    const jobs = await workOrderRepository.claimDueEmailUpdates(limit);
    if (jobs.length > 0) {
      console.log('[WO EMAIL QUEUE] due jobs claimed', {
        runId,
        pid: process.pid,
        count: jobs.length,
        jobs: jobs.map(({ work_order_id, generation, attempts, due_at }) => ({
          workOrderId: work_order_id,
          generation,
          attempt: attempts,
          dueAt: due_at,
        })),
      });
    }
    for (const job of jobs) {
      const context = {
        runId,
        pid: process.pid,
        workOrderId: job.work_order_id,
        generation: job.generation,
        attempt: job.attempts,
        dueAt: job.due_at,
      };
      try {
        const sent = await classificationEmailService.sendClassificationComplete(job.work_order_id, context, {
          beforeSend: async () => {
            const slot = await workOrderRepository.tryAcquireEmailSendSlot();
            if (!slot.allowed) {
              const error = new Error('Global Microsoft Graph send limit reached');
              error.code = 'EMAIL_SEND_RATE_LIMITED';
              error.retryAt = slot.retryAt;
              error.limit = slot.limit;
              error.windowSeconds = slot.windowSeconds;
              throw error;
            }
            console.log('[WO EMAIL QUEUE] global send slot acquired', {
              ...context,
              slotAt: slot.slotAt,
              limit: `${slot.limit}/${slot.windowSeconds}s`,
            });
          },
        });
        if (sent) {
          await workOrderRepository.markEmailUpdateSent(job.work_order_id, job.generation);
          console.log('[WO EMAIL QUEUE] job completed: email accepted', context);
        } else {
          const deferMinutes = 2;
          await workOrderRepository.deferEmailUpdate(
            job.work_order_id,
            deferMinutes,
            'Work order is not ready for update email; retry after classification/review or required metadata is complete'
          );
          console.log('[WO EMAIL QUEUE] job deferred: send service returned not-sent', {
            ...context,
            retryInMinutes: deferMinutes,
          });
        }
      } catch (error) {
        if (error.code === 'EMAIL_SEND_RATE_LIMITED' && error.retryAt) {
          await workOrderRepository.deferEmailUpdateUntil(
            job.work_order_id,
            error.retryAt,
            error.message
          );
          console.warn('[WO EMAIL QUEUE] job deferred by global send limit', {
            ...context,
            retryAt: error.retryAt,
            limit: `${error.limit}/${error.windowSeconds}s`,
          });
        } else {
          await workOrderRepository.retryEmailUpdate(job.work_order_id, job.attempts, error.message);
          const retryInSeconds = Math.min(3600, 30 * (2 ** Math.min(Math.max(job.attempts - 1, 0), 7)));
          console.error('[WO EMAIL QUEUE] job failed: retry scheduled', {
            ...context,
            error: error.message,
            retryInSeconds,
          });
        }
      }
      processed += 1;
    }
        // ...loop for (const job of jobs) selesai

    const nextAvailableAt = await workOrderRepository.getNextEmailUpdateAt();
    return {
      skipped: false,
      claimed: jobs.length,
      processed,
      runId,
      nextAvailableAt,
    };
    // return { skipped: false, claimed: jobs.length, processed, runId };
  } finally {
    running = false;
  }
};


module.exports = { processDueUpdates };
