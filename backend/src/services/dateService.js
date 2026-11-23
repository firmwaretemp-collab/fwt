const grantStatusRepository = require('../repositories/grantStatusRepository');
const workOrderRepository = require('../repositories/workOrderRepository');
const { calculateEta } = require('../utils/workingDays');

const recalculateEta = async (workOrderId) => {
  const wo = await workOrderRepository.findById(workOrderId);
  if (!wo || wo.assigned_coder_id == null || !wo.assigned_at) return null;

  const { total_work_hours: hours } =
    await grantStatusRepository.getCoderQueueHours(wo.assigned_coder_id, wo.assigned_at, wo.id);

  const eta = calculateEta(wo.assigned_at, hours);
  await grantStatusRepository.setEstimatedCompletion(wo.id, eta);
  return eta;
};

module.exports = { recalculateEta };
