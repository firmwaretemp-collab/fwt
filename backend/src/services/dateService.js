const grantStatusRepository = require('../repositories/grantStatusRepository');
const workOrderRepository = require('../repositories/workOrderRepository');
const { calculateEta } = require('../utils/workingDays');

const todayInBusinessTimezone = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: process.env.BUSINESS_TIME_ZONE || 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
};

const recalculateEta = async (workOrderId) => {
  const wo = await workOrderRepository.findById(workOrderId);
  if (!wo) return null;

  if (await workOrderRepository.areAllItemsNonFirmware(workOrderId)) {
    const eta = todayInBusinessTimezone();
    await grantStatusRepository.setEstimatedCompletion(wo.id, eta);
    return eta;
  }

  if (wo.assigned_coder_id == null || !wo.assigned_at) return null;

  const { total_work_hours: hours } =
    await grantStatusRepository.getCoderQueueHours(wo.assigned_coder_id, wo.assigned_at, wo.id);

  const eta = calculateEta(wo.assigned_at, hours);
  await grantStatusRepository.setEstimatedCompletion(wo.id, eta);
  return eta;
};

module.exports = { recalculateEta };
