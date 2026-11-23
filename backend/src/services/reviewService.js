const workOrderRepository = require('../repositories/workOrderRepository');
const complexityRepository = require('../repositories/complexityRepository');
const woItemRepository = require('../repositories/woItemRepository');
const classificationRepository = require('../repositories/classificationRepository');
const estimationRepository = require('../repositories/estimationRepository');
const estimationService = require('../services/estimationService');
const kbRepository = require('../repositories/kbRepository');
const { inputHash } = require('../services/classificationService');
const auditService = require('../services/auditService');
const telemetry = require('../services/classifyTelemetry');
const notificationService = require('../services/notificationService');
const workOrderAccessRepository = require('../repositories/workOrderAccessRepository');
const { ApiError } = require('../middleware/errorHandler');
const { buildKeywords } = require('../utils/tokenPolicy');
const { verifyAssignedCoder } = require('./workOrders/guards');
const classificationEmailService = require('./classificationEmailService');
const dateService = require('./dateService');

const reviewItem = async (itemId, { complexity_level_id, notes, keywords, semantic_assist_response, user_id, roles, ip_address, firmware_names, firmware_version }) => {
  const item = await woItemRepository.findItemWithWorkOrder(itemId);
  if (!item) {
    throw new ApiError(404, 'Work order item not found');
  }
  if (item.work_order_status === 'FINALIZED') {
    throw new ApiError(400, 'Finalized work orders cannot be reviewed');
  }

  const level = await estimationRepository.findComplexityLevelById(complexity_level_id);
  if (!level || !/^L[0-5]$/.test(level.code)) {
    throw new ApiError(400, 'complexity_level_id must reference an active L0-L5 level');
  }

  const classification = await classificationRepository.findByItemId(itemId);
  if (!classification || classification.status !== 'CODER_REVIEW') {
    throw new ApiError(400, 'Item is not awaiting coder review');
  }

  const assistShown = !!(classification.assist_kb_code);
  const assistResponse = semantic_assist_response || null;
  if (assistShown && !['ACCEPTED', 'IGNORED'].includes(assistResponse)) {
    throw new ApiError(400, 'Choose Accept or Ignore for the semantic suggestion before confirming');
  }

  const isFirmware = level.code !== 'L0';
  const firmwareNames = [];
  const seenFirmwareNames = new Set();
  for (const rawName of Array.isArray(firmware_names) ? firmware_names : []) {
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    const key = name.toLowerCase();
    if (!name || seenFirmwareNames.has(key)) continue;
    seenFirmwareNames.add(key);
    firmwareNames.push(name);
  }
  if (isFirmware && !firmwareNames.length) {
    throw new ApiError(400, 'firmware_names is required for firmware items (L1-L5)');
  }
  const firmwareVersion = typeof firmware_version === 'string' ? firmware_version.trim() : '';
  if (isFirmware && !firmwareVersion) {
    throw new ApiError(400, 'firmware_version is required for firmware items (L1-L5)');
  }
  const reason = notes?.trim()
    ? `Coder review: ${notes?.trim()}`
    : `Coder review confirmed ${level.code} (${level.name})`;
  const wo = await workOrderRepository.findById(item.work_order_id);

  const saved = await classificationRepository.reviewClassification({
    work_order_item_id: itemId,
    fw_related: isFirmware,
    complexity_level_id: level.id,
    classification_reason: reason,
    reviewed_by: user_id,
    input_hash: inputHash({
      title: item.title,
      description: item.description,
      documentation_readiness: item.documentation_readiness ?? null,
    }),
    kb_version: await kbRepository.getCorpusVersion(),
    assist_response: assistResponse,
    firmware_names: isFirmware ? firmwareNames : [],
  });
  if (!saved) {
    throw new ApiError(409, 'Item review was already completed; reload the queue');
  }

  // shortcut: first firmware-reviewed item sets the WO firmware; later items do not overwrite it
  if (isFirmware && !wo.firmware_version_id) {
    const firmware = await complexityRepository.upsertFirmwareVersion({
      complexityLevelId: level.id,
      name: firmwareNames[0],
      versionCode: firmwareVersion,
    });
    await workOrderRepository.setFirmwareVersion(item.work_order_id, firmware.id);
  }

  const estimation = await estimationService.createOrUpdateEstimation({
    work_order_item_id: itemId,
    complexity_level_id: level.id,
  });
  await dateService.recalculateEta(item.work_order_id);

  const learnedKbItem = await kbRepository.upsertCoderLearning({
    item_id: item.id,
    title: item.title,
    description: item.description,
    fw_related: isFirmware,
    complexity_level_id: level.id,
    keywords: buildKeywords(item.title, item.description, keywords),
  });

  await auditService.log({
    user_id,
    action: 'ITEM_REVIEWED',
    entity_type: 'WORK_ORDER_ITEM',
    entity_id: itemId,
    work_order_id: item.work_order_id,
    details: { complexity_code: level.code, fw_related: isFirmware },
    ip_address,
  });

  const suggestionKbId = assistShown
    ? classification.assist_kb_id
    : await classificationRepository.findTopMatch(classification.id);

  await auditService.log({
    user_id,
    action: telemetry.REVIEWED_ACTION,
    entity_type: 'WORK_ORDER_ITEM',
    entity_id: itemId,
    work_order_id: item.work_order_id,
    details: telemetry.buildReviewedDetails({
      classificationId: saved.id,
      finalFw: isFirmware,
      finalComplexityId: level.id,
      levelCode: level.code,
      suggestionMethod: classification.classification_method,
      suggestionKbId,
      assistShown,
      assistResponse,
      assistKbId: classification.assist_kb_id,
      assistKbCode: classification.assist_kb_code,
    }),
    ip_address,
  });

  const remaining = await workOrderRepository.countCoderReviewRemainingByWorkOrderId(item.work_order_id);
if (remaining === 0) {
  const granteeIds = await workOrderAccessRepository.findUserIdsByWorkOrderId(item.work_order_id);
  const recipientIds = new Set([item.wo_created_by, ...granteeIds].filter((x) => x != null));
  for (const uid of recipientIds) {
    notificationService.notify({ user_id: uid, status: 'ITEM_REVIEWED', message: `All items in ${item.wo_number} have been reviewed by a FW engineer`, entity_id: item.work_order_id });
  }
  await classificationEmailService.sendClassificationComplete(item.work_order_id); // plain email to created_by
}

  return {
    ...saved,
    complexity_code: level.code,
    complexity_name: level.name,
    estimated_hours: estimation && estimation.breakdown
      ? Number(estimation.breakdown.total_hours)
      : null,
    learned_kb_code: learnedKbItem.kb_code,
  };
};

const correctReviewedItem = async (itemId, { complexity_level_id, reason, user_id, roles, ip_address }) => {
  const item = await woItemRepository.findItemWithWorkOrder(itemId);
  if (item) {
    const wo = await workOrderRepository.findById(item.work_order_id);
    await verifyAssignedCoder(wo, user_id, roles || []);
  }
  const correction = await classificationRepository.correctReviewedClassification({
    work_order_item_id: itemId,
    reviewed_by: user_id,
    complexity_level_id,
    reason: reason?.trim() || null,
    keywords: item ? buildKeywords(item.title, item.description) : null,
  });

  if (correction.error === 'NOT_FOUND') throw new ApiError(404, 'Work order item not found');
  if (correction.error === 'LOCKED') throw new ApiError(409, 'Classification corrections are unavailable after production starts');
  if (correction.error === 'NOT_REVIEWED') throw new ApiError(409, 'Only resolved classifications can be corrected');
  if (correction.error === 'INVALID_LEVEL') throw new ApiError(400, 'complexity_level_id must reference an active L0-L5 level');
  if (correction.error === 'UNCHANGED') throw new ApiError(400, 'The item already has that complexity level');

  await auditService.log({
    user_id,
    action: 'ITEM_CLASSIFICATION_CORRECTED',
    entity_type: 'WORK_ORDER_ITEM',
    entity_id: Number(itemId),
    work_order_id: correction.item.work_order_id,
    details: {
      wo_number: correction.item.wo_number,
      item_number: correction.item.item_number,
      reason: reason?.trim() || null,
      previous: correction.previous,
      corrected: {
        complexity_level_id: correction.level.id,
        complexity_code: correction.level.code,
        fw_related: correction.fw_related,
        status: correction.status,
        reviewed_by: correction.classification.reviewed_by,
        reviewed_at: correction.classification.reviewed_at,
        estimated_hours: correction.estimated_hours,
        verification_mh: correction.verification_mh,
      },
      production_task_change: correction.production_task_change,
      learned_kb_code: correction.learned_kb?.kb_code || null,
    },
    ip_address,
  });
  await dateService.recalculateEta(correction.item.work_order_id);

  return {
    item_id: Number(itemId),
    complexity_level_id: correction.level.id,
    complexity_code: correction.level.code,
    complexity_name: correction.level.name,
    fw_related: correction.fw_related,
    classification_status: correction.status,
    estimated_hours: correction.estimated_hours,
    production_task_change: correction.production_task_change,
  };
};



module.exports = { reviewItem, correctReviewedItem};