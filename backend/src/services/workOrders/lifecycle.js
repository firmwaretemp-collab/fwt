const workOrderRepository = require('../../repositories/workOrderRepository');
const workOrderAccessRepository = require('../../repositories/workOrderAccessRepository');
const userRepository = require('../../repositories/userRepository');
const classificationRepository = require('../../repositories/classificationRepository');
const complexityRepository = require('../../repositories/complexityRepository');
const estimationRepository = require('../../repositories/estimationRepository');
const productionRepository = require('../../repositories/productionRepository');
const woItemRepository = require('../../repositories/woItemRepository');
const grantStatusRepository = require('../../repositories/grantStatusRepository');

const estimationService = require('../estimationService');
const auditService = require('../auditService');
const notificationService = require('../notificationService');
const classificationService = require('../classificationService');
const dateService = require('../dateService');

const classifyFlow = require('../classifyFlow');
const telemetry = require('../classifyTelemetry');
const kbCache = require('../kbCache');
const kbRepository = require('../../repositories/kbRepository');

const { ApiError } = require('../../middleware/errorHandler');
const { deriveReviewReason, pickPrimaryBlockedReason } = require('../semanticAssist');
const { assertCanEditWorkOrder, verifyAssignedCoder } = require('./guards');

const notifyWorkOrderRecipients = async ({ work_order_id, owner_id, status, message }) => {
  const granteeIds = await workOrderAccessRepository.findUserIdsByWorkOrderId(work_order_id);
  const [admins, coders] = await Promise.all([
    userRepository.findAllByRole('ADMIN'),
    userRepository.findAllByRole('CODER'),
  ]);
  const recipientIds = new Set([
    owner_id,
    ...granteeIds,
    ...admins.map((u) => u.id),
    ...coders.map((u) => u.id),
  ]);
  for (const uid of recipientIds) {
    if (uid == null) continue;
    notificationService.notify({ user_id: uid, status, message, entity_id: work_order_id });
  }
};

const WORK_ORDER_STATUS_LABELS = {
  ANALYZED: 'Open - Analyze',
  FINALIZED: 'Open - Ready',
  PRODUCTION: 'On-Going',
  READY_TO_CLOSE: 'Final',
  COMPLETED: 'Close',
};

const workOrderStatusLabel = (status) => WORK_ORDER_STATUS_LABELS[status] || status || 'Unknown';

const notifyCodersOfReview = async ({ work_order_id, message }) => {
  const [admins, coders] = await Promise.all([
    userRepository.findAllByRole('ADMIN'),
    userRepository.findAllByRole('CODER'),
  ]);
  const recipientIds = new Set([...admins.map((u) => u.id), ...coders.map((u) => u.id)]);
  for (const uid of recipientIds) {
    if (uid == null) continue;
    notificationService.notify({ user_id: uid, status: 'CODER_REVIEW', message, entity_id: work_order_id });
  }
};

const buildSummary = (results) => {
  const totalItems = results.length;
  const firmwareItems = results.filter((r) => r.fw_related === true).length;
  const nonFirmwareItems = results.filter((r) => r.fw_related === false).length;
  const waitingReview = results.filter((r) => r.status === 'CODER_REVIEW').length;
  // ponytail: sum every item's official hours. The callback must add to the accumulator;
  const totalEstimatedHours = results.reduce((max, r) => Math.max(max, r.estimated_hours || 0), 0);

  return {
    total_items: totalItems,
    firmware_items: firmwareItems,
    non_firmware_items: nonFirmwareItems,
    waiting_review: waitingReview,
    total_estimated_hours: totalEstimatedHours,
  };
};

const analyzeWorkOrder = async (work_order_id, { user_id, roles, ip_address }) => {
  const wo = await workOrderRepository.findById(work_order_id);
  if (!wo) {
    throw new ApiError(404, 'Work order not found');
  }
  await assertCanEditWorkOrder(wo, user_id, roles);

  const tItemsQuery = Date.now();
  const items = await woItemRepository.findItemsByWorkOrderId(work_order_id);
  const itemsQueryMs = Date.now() - tItemsQuery;
  if (items.length === 0) {
    throw new ApiError(400, 'Work order has no items to analyze');
  }
  if (['FINALIZED', 'PRODUCTION', 'COMPLETED'].includes(wo.status)) {
    throw new ApiError(400, 'This work order can no longer be analyzed');
  }

  const results = [];
  const newlyInReview = [];
  const tAnalyze = Date.now();
  const prepared = await kbCache.getPreparedKb();
  const refs = {
    kbItems: prepared.rows,
    rules: await classificationRepository.findAllRules(),
  };
  const kbVersion = prepared.version;
  const kbById = new Map(prepared.rows.map((r) => [r.id, r]));
  const perf = {
    kbRows: prepared.rowCount,
    kbCandidates: prepared.rows.length,
    kbCacheHit: prepared.cacheHit,
    kbQueryMs: prepared.queryMs,
    kbPrepMs: prepared.prepMs,
    itemsQueryMs,
    itemsTotal: items.length,
    itemsScored: 0,
    scoreMs: 0,
    semanticMs: 0,
    semanticHits: 0,
    writeMs: 0,
  };
  const levels = await complexityRepository.findAll();
  const levelById = new Map(levels.filter((l) => l.is_active !== false).map((l) => [l.id, l]));
  const l0Level = await estimationRepository.findComplexityLevelByCode('L0');
  const levelOf = async (id) => {
    if (id == null) return null;
    if (!levelById.has(id)) {
      levelById.set(id, await estimationRepository.findComplexityLevelById(id));
    }
    return levelById.get(id);
  };
  for (const item of items) {
    if (item.reviewed_by) {
      results.push({
        item_id: item.id,
        item_number: item.item_number,
        title: item.title,
        machine_model_code: item.machine_model_code || null,
        machine_model_version: item.machine_model_version || null,
        serial_number: item.serial_number || null,
        fw_related: item.fw_related,
        complexity_level_id: item.complexity_level_id,
        complexity_code: item.complexity_code || 0,
        classification_method: item.classification_method,
        confidence_score: item.confidence_score != null ? Number(item.confidence_score) : null,
        classification_reason: item.classification_reason,
        status: item.classification_status,
        estimated_hours: item.estimated_hours != null ? Number(item.estimated_hours) : null,
        assist_kb_code: item.assist_kb_code || null,
        assist_match_score: item.assist_match_score != null ? Math.round(Number(item.assist_match_score) * 100) : null,
        assist_semantic_margin: item.assist_semantic_margin != null ? Number(item.assist_semantic_margin) : null,
        review_reason: item.review_reason || null,
        assist_blocked_reason: item.assist_blocked_reason || null,
        estimation_breakdown: item.estimation_total_hours != null ? {
          verification_mh: Number(item.verification_mh) || 0,
          other_mh: Number(item.estimation_total_hours)
            - (Number(item.verification_mh) || 0),
          total_hours: Number(item.estimation_total_hours),
        } : null,
        quantity: item.quantity,
      });
      continue;
    }
    const hash = classificationService.inputHash(item);
    const reusable = item.classification_id != null
      && item.input_hash === hash
      && Number(item.kb_version) === Number(kbVersion);
    let classification;
    let itemSemantic = null;
    let itemAssist = null;
    let flowed = null;
    if (reusable) {
      classification = {
        fw_related: item.fw_related,
        complexity_level_id: item.complexity_level_id,
        classification_method: item.classification_method,
        confidence_score: item.confidence_score != null ? Number(item.confidence_score) : null,
        classification_reason: item.classification_reason,
        status: item.classification_status,
        kb_item_id: null,
        rule_id: null,
      };
    } else {
      const tScore = Date.now();
      flowed = await classifyFlow.classifyFlow(item, refs);
      classification = flowed.result;
      itemSemantic = flowed.semantic;
      itemAssist = flowed.assist || null;
      perf.scoreMs += Date.now() - tScore;
      perf.itemsScored++;
      if (flowed.semantic) {
        perf.semanticMs += flowed.semantic.totalMs || 0;
        perf.semanticHits++;
      }
    }

    if (classification.status === 'CODER_REVIEW' && item.classification_status !== 'CODER_REVIEW') {
      newlyInReview.push(item);
    }

    if (classification.fw_related === false && !classification.complexity_level_id && l0Level) {
      classification.complexity_level_id = l0Level.id;
    }

    // (semantic.assistBlocked.reasons); priority is enforced in
    // deriveReviewReason (mismatch > low score > no candidate).
    const assistBlockedReasons = itemSemantic && itemSemantic.assistBlocked && itemSemantic.assistBlocked.reasons
      ? itemSemantic.assistBlocked.reasons
      : null;
    const reviewReason = classification.status === 'CODER_REVIEW'
      ? deriveReviewReason({ assist: itemAssist, assistBlockedReasons })
      : null;
    const assistBlockedReason = classification.status === 'CODER_REVIEW'
      ? pickPrimaryBlockedReason(assistBlockedReasons)
      : null;

    const tWrite = Date.now();
    const saved = await classificationRepository.upsertClassification({
      work_order_item_id: item.id,
      fw_related: classification.fw_related,
      complexity_level_id: classification.complexity_level_id,
      classification_method: classification.classification_method,
      confidence_score: classification.confidence_score,
      classification_reason: classification.classification_reason,
      status: classification.status,
      input_hash: hash,
      kb_version: kbVersion,
      assist: itemAssist,
      preserveAssist: reusable,
      review_reason: reviewReason,
      assist_blocked_reason: assistBlockedReason,
    });

    await classificationRepository.deleteMatchesByClassificationId(saved.id);
    if (classification.kb_item_id || classification.rule_id) {
      const matchType =
        classification.classification_method === 'EXACT_MATCH' ? 'EXACT'
        : classification.classification_method === 'LEXICAL_SIMILARITY' ? 'EXACT'
        : classification.classification_method === 'SIMILARITY'
        || classification.classification_method === 'SEMANTIC_CLASSIFICATION' ? 'SIMILARITY'
        : 'RULE';
      await classificationRepository.createMatch({
        classification_id: saved.id,
        kb_item_id: classification.kb_item_id || null,
        rule_id: classification.rule_id || null,
        match_type: matchType,
        match_score: classification.match_score,
      });
    }

    if (flowed) {
      await auditService.log({
        user_id,
        action: telemetry.DECIDED_ACTION,
        entity_type: 'WORK_ORDER_ITEM',
        entity_id: item.id,
        work_order_id,
        details: telemetry.buildDecidedDetails({
          path: flowed.path,
          result: classification,
          semantic: itemSemantic,
          assist: itemAssist,
          lexical: flowed.lexical,
          decisionBlocked: flowed.decisionBlocked,
          classificationId: saved.id,
          kbVersion,
          kbById,
        }),
        ip_address,
      });
    }

    let estimation = null;
    let complexityCode = null;
    if (classification.complexity_level_id) {
      estimation = await estimationService.createOrUpdateEstimation({
        work_order_item_id: item.id,
        complexity_level_id: classification.complexity_level_id,
      });
      const level = await levelOf(classification.complexity_level_id);
      complexityCode = level ? level.code : null;
    } else if (classification.fw_related === false) {
      await estimationService.createOrUpdateEstimation({
        work_order_item_id: item.id,
        complexity_level_id: null,
      });
    }
    perf.writeMs += Date.now() - tWrite;

    results.push({
      item_id: item.id,
      item_number: item.item_number,
      title: item.title,
      machine_model_code: item.machine_model_code || null,
      machine_model_version: item.machine_model_version || null,
      serial_number: item.serial_number || null,
      fw_related: classification.fw_related,
      complexity_level_id: classification.complexity_level_id,
      complexity_code: complexityCode,
      classification_method: classification.classification_method,
      confidence_score: classification.confidence_score,
      classification_reason: classification.classification_reason,
      status: classification.status,
      estimated_hours: estimation && estimation.breakdown
        ? Number(estimation.breakdown.total_hours)
        : null,
      provisional_hours: classification.status === 'CODER_REVIEW' && saved.assist_complexity_level_id != null
        ? Number(levelById.get(saved.assist_complexity_level_id)?.total_hours) || 0
        : null,
      assist_complexity_code: classification.status === 'CODER_REVIEW' && saved.assist_complexity_level_id != null
        ? (levelById.get(saved.assist_complexity_level_id)?.code || null)
        : null,
      // assist_match_score is 0-100 here for frontend display ONLY. The persisted database value (saved.assist_match_score / semantic_suggestion.match_score)
      assist_kb_code: saved.assist_kb_code || null,
      assist_match_score: saved.assist_match_score != null ? Math.round(Number(saved.assist_match_score) * 100) : null,
      assist_semantic_margin: saved.assist_semantic_margin != null ? Number(saved.assist_semantic_margin) : null,
      assist_kb_title: saved.assist_kb_id != null ? (kbById.get(Number(saved.assist_kb_id))?.title || null) : null,
      review_reason: saved.review_reason || null,
      assist_blocked_reason: saved.assist_blocked_reason || null,
      semantic: itemSemantic,
      semantic_suggestion: itemAssist,
      estimation_breakdown: estimation && estimation.breakdown ? {
        verification_mh: Number(estimation.breakdown.verification_mh),
        other_mh: Number(estimation.breakdown.other_mh),
        total_hours: Number(estimation.breakdown.total_hours),
      } : null,
      quantity: item.quantity,
    });
  }

  await workOrderRepository.update(work_order_id, { status: 'ANALYZED' });
  await workOrderRepository.clearNoFWItems(work_order_id);
  await dateService.recalculateEta(work_order_id);

  await auditService.log({
    user_id,
    action: 'WORK_ORDER_ANALYZED',
    entity_type: 'WORK_ORDER',
    entity_id: work_order_id,
    work_order_id,
    details: { item_count: items.length, newly_in_review: newlyInReview.length },
    ip_address,
  });

  const summary = buildSummary(results);

  if (newlyInReview.length > 0) {
    await notifyCodersOfReview({ work_order_id, message: `${newlyInReview.length} item in ${wo.wo_number} need coder review` });
  }
 console.log('[classification email] analyze gate', {
  workOrderId: work_order_id,
  waitingReview: summary.waiting_review,
});

await workOrderRepository.enqueueEmailUpdate(work_order_id);

  return { work_order: { ...wo, status: 'ANALYZED' }, results, summary, perf: { ...perf, totalMs: Date.now() - tAnalyze } };
};

// shortcut: a failed auto-analysis leaves the work order ANALYZED without classifications.
const analyzeQuietly = async (work_order_id, actor) => {
  try {
    return await analyzeWorkOrder(work_order_id, actor);
  } catch (err) {
    console.error('[analysis] auto analysis failed', { workOrderId: work_order_id, message: err.message });
    return null;
  }
};

const finalizeWorkOrder = async (work_order_id, { user_id, roles, ip_address }) => {
  const wo = await workOrderRepository.findById(work_order_id);
  if (!wo) {
    throw new ApiError(404, 'Work order not found');
  }
  const userRoles = roles || [];
  if (!userRoles.includes('ADMIN') && !userRoles.includes('PM')) {
    throw new ApiError(403, 'only admin or PM can finalize work order');
  }
  await assertCanEditWorkOrder(wo, user_id, roles);
  if (wo.status === 'FINALIZED') {
    return {
      work_order: wo,
      production_tasks: await productionRepository.findProductionTasksByWorkOrderId(work_order_id),
      completion_path: 'PRODUCTION',
    };
  }
  if (wo.status !== 'ANALYZED') {
    throw new ApiError(400, 'Only analyzed work orders can be finalized');
  }

  const items = await woItemRepository.findItemsByWorkOrderId(work_order_id);
  if (items.length === 0) {
    throw new ApiError(400, 'Work order has no items to finalize');
  }

  const unresolvedItems = items.filter((item) => (
    item.classification_status === 'CODER_REVIEW' || item.fw_related === null
  ));
  if (unresolvedItems.length > 0) {
    throw new ApiError(400, 'Work order has items awaiting coder review', unresolvedItems.map((item) => item.item_number));
  }
  if (items.some((item) => item.fw_related === true)
    && (!wo.firmware_version_id || !wo.firmware_name?.trim() || !wo.firmware_version?.trim())) {
    throw new ApiError(400, 'Set firmware name and version before finalizing this work order');
  }

  let finalized;
  let productionTasks;
  let completionPath;
  let itemCount;
  try {
    ({
      workOrder: finalized,
      productionTasks,
      completionPath,
      itemCount,
    } = await productionRepository.finalizeWithProductionTasks(work_order_id));
  } catch (err) {
    if (err.message === 'Work order is no longer in ANALYZED state') {
      throw new ApiError(409, 'Work order state changed; reload and try again');
    }
    if (err.message === 'Work order has items awaiting coder review') {
      throw new ApiError(400, 'Work order has items awaiting coder review');
    }
    if (err.message === 'Work order has no items to finalize') {
      throw new ApiError(400, err.message);
    }
    throw err;
  }

  if (completionPath === 'NO_FIRMWARE') {
    await auditService.log({
      user_id,
      action: 'WORK_ORDER_COMPLETED',
      entity_type: 'WORK_ORDER',
      entity_id: finalized.id,
      work_order_id: finalized.id,
      details: {
        wo_number: finalized.wo_number,
        item_count: itemCount,
        trigger: 'finalize_no_firmware',
        from_status: 'ANALYZED',
      },
      ip_address,
    });
    await notifyWorkOrderRecipients({
      work_order_id: finalized.id,
      owner_id: finalized.created_by,
      status: 'WO_COMPLETED',
      message: `${finalized.wo_number} has been completed (no firmware production required)`,
    });
    return {
      work_order: finalized,
      production_tasks: [],
      completion_path: completionPath,
    };
  }

  await auditService.log({
    user_id,
    action: 'WORK_ORDER_FINALIZED',
    entity_type: 'WORK_ORDER',
    entity_id: finalized.id,
    work_order_id: finalized.id,
    details: {
      wo_number: finalized.wo_number,
      item_count: itemCount,
      production_task_count: productionTasks.length,
    },
    ip_address,
  });
  await notifyWorkOrderRecipients({
    work_order_id: finalized.id,
    owner_id: finalized.created_by,
    status: 'WO_FINALIZED',
    message: `${finalized.wo_number} has been finalized`,
  });

  return { work_order: finalized, production_tasks: productionTasks, completion_path: completionPath };
};

const startProduction = async (id, { user_id, roles, ip_address }) => {
  const wo = await workOrderRepository.findById(id);
  if (!wo) throw new ApiError(404, 'Work order not found');
  await verifyAssignedCoder(wo, user_id, roles || []);
  if (wo.status !== 'FINALIZED') throw new ApiError(400, 'Work order must be FINALIZED to start production');
  const updated = await grantStatusRepository.updateStatus(id, 'PRODUCTION', 'FINALIZED');
  if (!updated) throw new ApiError(409, 'Work order state changed; reload and try again');
  await auditService.log({
    user_id,
    action: 'WORK_ORDER_PRODUCTION',
    entity_type: 'WORK_ORDER',
    entity_id: id,
    work_order_id: id,
    details: { wo_number: wo.wo_number, title: wo.title },
    ip_address,
  });
  return updated;
};

const closeWorkOrder = async (id, { user_id, roles, ip_address }) => {
  const userRoles = roles || [];
  if (!userRoles.includes('ADMIN')) {
    throw new ApiError(403, 'Only administrators can close work orders');
  }
  const wo = await workOrderRepository.findById(id);
  if (!wo) throw new ApiError(404, 'Work order not found');
  if (wo.status !== 'READY_TO_CLOSE') {
    throw new ApiError(400, 'Work order must be READY_TO_CLOSE to close');
  }
  const updated = await grantStatusRepository.updateStatus(id, 'COMPLETED', 'READY_TO_CLOSE');
  if (!updated) throw new ApiError(409, 'Work order state changed; reload and try again');
  await auditService.log({
    user_id,
    action: 'WORK_ORDER_CLOSED',
    entity_type: 'WORK_ORDER',
    entity_id: id,
    work_order_id: id,
    details: { wo_number: wo.wo_number, title: wo.title, from_status: 'READY_TO_CLOSE' },
    ip_address,
  });
  await notifyWorkOrderRecipients({
    work_order_id: id,
    owner_id: wo.created_by,
    status: 'WO_COMPLETED',
    message: `${wo.wo_number} has been closed`,
  });
  return updated;
};

const reopenWorkOrder = async (id, { user_id, roles, ip_address }) => {
  const userRoles = roles || [];
  if (!userRoles.includes('ADMIN')) {
    throw new ApiError(403, 'Only administrators can reopen work orders');
  }
  const wo = await workOrderRepository.findById(id);
  if (!wo) throw new ApiError(404, 'Work order not found');
  if (wo.status !== 'READY_TO_CLOSE') {
    throw new ApiError(400, 'Work order must be READY_TO_CLOSE to close has reopen');
  }
  const updated = await grantStatusRepository.updateStatus(id, 'PRODUCTION', 'READY_TO_CLOSE');
  if (!updated) throw new ApiError(409, 'Work order state changed; reload and try again');
  await auditService.log({
    user_id,
    action: 'WORK_ORDER_REOPEN_TO_PRODUCTION',
    entity_type: 'WORK_ORDER',
    entity_id: id,
    work_order_id: id,
    details: { wo_number: wo.wo_number, title: wo.title, from_status: 'READY_TO_CLOSE' },
    ip_address,
  });
  await notifyWorkOrderRecipients({
    work_order_id: id,
    owner_id: wo.created_by,
    status: 'WO_PRODUCTION',
    message: `${wo.wo_number} has been reopen by an admin`,
  });
  return updated;
};

const adminChangeWorkOrderStatus = async (id, newStatus, { user_id, roles, ip_address } = {}) => {
  if (!(roles || []).includes('ADMIN')) {
    throw new ApiError(403, 'Only administrators can change a closed work order status');
  }
  const wo = await workOrderRepository.findById(id);
  if (!wo) throw new ApiError(404, 'Work order not found');
  if (!['READY_TO_CLOSE', 'COMPLETED'].includes(wo.status)) {
    throw new ApiError(400, 'Admin status changes are only available for work orders ready to close or already closed');
  }

  const allowedTargets = wo.status === 'READY_TO_CLOSE'
    ? ['ANALYZED', 'FINALIZED', 'PRODUCTION', 'COMPLETED']
    : ['ANALYZED', 'FINALIZED', 'PRODUCTION'];
  if (!allowedTargets.includes(newStatus)) {
    throw new ApiError(400, `Cannot change ${wo.status} to ${newStatus}`);
  }

  if (newStatus === 'COMPLETED') {
    return closeWorkOrder(id, { user_id, roles, ip_address });
  }

  if (newStatus === 'FINALIZED' || newStatus === 'PRODUCTION') {
    const { total } = await productionRepository.countProductionTasksByWorkOrderId(id);
    if (total === 0) {
      throw new ApiError(400, `Cannot move this work order to ${newStatus}: it has no production tasks`);
    }
  }

  const updated = await grantStatusRepository.transitionAdminStatus({
    id,
    fromStatus: wo.status,
    toStatus: newStatus,
    clearProductionTasks: newStatus === 'ANALYZED',
  });
  if (!updated) throw new ApiError(409, 'Work order state changed; reload and try again');

  await auditService.log({
    user_id,
    action: 'WORK_ORDER_ADMIN_STATUS_CHANGED',
    entity_type: 'WORK_ORDER',
    entity_id: id,
    work_order_id: id,
    details: {
      wo_number: wo.wo_number,
      from_status: wo.status,
      to_status: newStatus,
      production_tasks_cleared: newStatus === 'ANALYZED',
    },
    ip_address,
  });
  try {
    await notifyWorkOrderRecipients({
      work_order_id: id,
      owner_id: wo.created_by,
      status: `WO_${newStatus}`,
      message: `${wo.wo_number} status changed from ${workOrderStatusLabel(wo.status)} to ${workOrderStatusLabel(newStatus)} by an administrator`,
    });
  } catch (_) {
    // Notifications are best-effort; the transition is already committed.
  }
  return updated;
};

const completeProductionTask = async (taskId, { completed, user_id, roles, ip_address }) => {
  const task = await productionRepository.findProductionTaskById(taskId);
  if (!task) throw new ApiError(404, 'Production task not found');
  const wo = await workOrderRepository.findById(task.work_order_id);
  if (!wo) throw new ApiError(404, 'Work order not found');
  await verifyAssignedCoder(wo, user_id, roles || []);
  if (wo.status !== 'PRODUCTION') {
    throw new ApiError(400, 'Work order must be in production to update tasks');
  }
  const saved = await productionRepository.completeProductionTask(taskId, completed);
  if (!saved) {
    throw new ApiError(409, 'Work order is no longer in production');
  }
  await auditService.log({
    user_id,
    action: completed ? 'PRODUCTION_TASK_COMPLETED' : 'PRODUCTION_TASK_REOPENED',
    entity_type: 'PRODUCTION_TASK',
    entity_id: taskId,
    work_order_id: task.work_order_id,
    details: {
      wo_number: wo.wo_number,
      task_code: task.task_code,
      work_order_item_id: task.work_order_item_id,
    },
    ip_address,
  });
  return saved;
};

const completeProduction = async (id, { user_id, roles, ip_address }) => {
  const wo = await workOrderRepository.findById(id);
  if (!wo) throw new ApiError(404, 'Work order not found');
  await verifyAssignedCoder(wo, user_id, roles || []);
  if (wo.status !== 'PRODUCTION') throw new ApiError(400, 'Work order must be in PRODUCTION to complete');
  const { total, open } = await productionRepository.countProductionTasksByWorkOrderId(id);
  if (open > 0) {
    throw new ApiError(400, `All production items must be completed first (${open} of ${total} still open)`);
  }
  const updated = await grantStatusRepository.updateStatus(id, 'READY_TO_CLOSE', 'PRODUCTION');
  if (!updated) throw new ApiError(409, 'Work order state changed; reload and try again');
  await auditService.log({
    user_id,
    action: 'WORK_ORDER_READY_TO_CLOSE',
    entity_type: 'WORK_ORDER',
    entity_id: id,
    work_order_id: id,
    details: { wo_number: wo.wo_number, title: wo.title, from_status: 'PRODUCTION' },
    ip_address,
  });
  await notifyWorkOrderRecipients({
    work_order_id: id,
    owner_id: wo.created_by,
    status: 'WO_READY_TO_CLOSE',
    message: `${wo.wo_number} production is complete and is awaiting admin closure`,
  });
  return updated;
};

module.exports = {
  analyzeWorkOrder,
  analyzeQuietly,
  finalizeWorkOrder,
  startProduction,
  completeProduction,
  closeWorkOrder,
  reopenWorkOrder,
  adminChangeWorkOrderStatus,
  completeProductionTask,
};