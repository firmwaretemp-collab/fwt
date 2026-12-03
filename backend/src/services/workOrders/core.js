const workOrderRepository = require('../../repositories/workOrderRepository');
const complexityRepository = require('../../repositories/complexityRepository');
const userRepository = require('../../repositories/userRepository');
const auditService = require('../auditService');
const classificationService = require('../classificationService');
const lifecycle = require('./lifecycle');
const kbRepository = require('../../repositories/kbRepository');
const productionRepository = require('../../repositories/productionRepository');
const woItemRepository = require('../../repositories/woItemRepository');
const grantStatusRepository = require('../../repositories/grantStatusRepository');
const dateService = require('../dateService');

const { ApiError } = require('../../middleware/errorHandler');
const { validatePagination, paginatedPayload } = require('../../utils/pagination');
const { assertOptionalDate } = require('../../utils/validation');
const { resolveGroupTargets, assertCanEditWorkOrder, verifyAssignedCoder } = require('./guards');

const listWorkOrders = async ({ page = 1, limit = 15, search = '', status = '', machineModelCode = '', complexity = '', classificationStatus = '', from = '', to = '' } = {}) => {
  const { page: parsedPage, limit: parsedLimit } = validatePagination(page, limit);
  assertOptionalDate('from', from);
  assertOptionalDate('to', to);
  const res = await workOrderRepository.findAll({
    page: parsedPage,
    limit: parsedLimit,
    search: typeof search === 'string' ? search.slice(0, 100) : '',
    status: typeof status === 'string' ? status : '',
    machineModelCode: typeof machineModelCode === 'string' ? machineModelCode.trim() : '',
    complexity: typeof complexity === 'string' ? complexity : '',
    classificationStatus: typeof classificationStatus === 'string' ? classificationStatus : '',
    from: typeof from === 'string' ? from : '',
    to: typeof to === 'string' ? to : '',
  });
  return paginatedPayload(res.items.map(({ total, ...rest }) => rest), res.total, parsedPage, parsedLimit);
};

const listCoderReviewQueue = async ({ page = 1, limit = 15 } = {}) => {
  const { page: parsedPage, limit: parsedLimit } = validatePagination(page, limit);
  const res = await workOrderRepository.findCoderReviewQueue({ page: parsedPage, limit: parsedLimit });
  return paginatedPayload(res.items.map(({ total, ...rest }) => rest), res.total, parsedPage, parsedLimit);
};

const listPendingReviewQueue = async ({ page = 1, limit = 15, wo = '', firmwareVersion = '' } = {}) => {
  const { page: parsedPage, limit: parsedLimit } = validatePagination(page, limit);
  const res = await workOrderRepository.findPendingReviewQueue({
    page: parsedPage,
    limit: parsedLimit,
    wo: typeof wo === 'string' ? wo.trim() : '',
    firmwareVersion: typeof firmwareVersion === 'string' ? firmwareVersion.trim() : '',
  });
  return paginatedPayload(res.items.map(({ total, ...rest }) => rest), res.total, parsedPage, parsedLimit);
};

const getWorkOrder = async (id) => {
  const wo = await workOrderRepository.findById(id);
  if (!wo) {
    throw new ApiError(404, 'Work order not found');
  }
  const productionTasks = await productionRepository.findProductionTasksByWorkOrderId(id);
  const groups = await workOrderRepository.findGroupsByWorkOrderId(id);
  const items = await woItemRepository.findItemsByWorkOrderId(id);
  const kbVersion = await kbRepository.getCorpusVersion();
  const stamped = items.map((item) => ({
    ...item,
    verdict_stale: item.classification_id != null && item.reviewed_by == null && (
      item.input_hash !== classificationService.inputHash(item) ||
      Number(item.kb_version) !== Number(kbVersion)
    ),
  }));
  return { ...wo, groups, items: stamped, production_tasks: productionTasks };
};

const resolveGroupTargetsAll = async (groups) => {
  const resolved = [];
  for (const group of groups || []) {
    const targets = await resolveGroupTargets(group.machine_model_id);
    resolved.push({ ...targets, serial_number: group.serial_number });
  }
  return resolved;
};

const createWorkOrder = async ({ wo_number, customer, created_by, groups, items, revision = 0, overwrite = false, roles = [], ip_address }) => {
  if (revision !== null && revision !== undefined && (!Number.isInteger(revision) || revision < 0)) {
    throw new ApiError(422, 'Work order revision must be a non-negative integer', ['revision']);
  }
  const hasRevision = Number.isInteger(revision) && revision >= 0;
  const normalizedRevision = hasRevision ? revision : 0;

  const existing = await workOrderRepository.findByWoNumber(wo_number);
  if (existing) {
    // Do not offer duplicate/overwrite actions to users who cannot edit this WO.
    await assertCanEditWorkOrder(existing, created_by, roles);

    if (!overwrite) {
      throw new ApiError(
        409,
        `Work order ${existing.wo_number} already exists at revision ${existing.revision}`,
        [],
        {
          code: 'WO_DUPLICATE',
          existing_work_order_id: existing.id,
          existing_wo_number: existing.wo_number,
          existing_revision: existing.revision,
          existing_status: existing.status,
        }
      );
    }

    if (!hasRevision) {
      throw new ApiError(422, 'Could not determine the uploaded work order revision', ['revision']);
    }
    if (normalizedRevision <= Number(existing.revision)) {
      throw new ApiError(
        409,
        `Uploaded revision ${normalizedRevision} must be newer than current revision ${existing.revision}`,
        [],
        {
          code: 'WO_REVISION_NOT_NEWER',
          uploaded_revision: normalizedRevision,
          existing_revision: Number(existing.revision),
        }
      );
    }

    const wo = await workOrderRepository.reviseWithGroups({
      id: existing.id,
      customer,
      groups: await resolveGroupTargetsAll(groups),
      items,
      revision: normalizedRevision,
    });
    await auditService.log({
      user_id: created_by,
      action: 'WORK_ORDER_REVISED',
      entity_type: 'WORK_ORDER',
      entity_id: wo.id,
      work_order_id: wo.id,
      details: {
        wo_number: wo.wo_number,
        revision: { from: wo.previous_revision, to: wo.revision },
        group_count: wo.groups.length,
        item_count: (wo.items || []).length,
      },
      ip_address,
    });
    const analysis = await lifecycle.analyzeQuietly(wo.id, { user_id: created_by, roles, ip_address });
    return { ...wo, revised: true, analysis: analysis?.summary || null };
  }

  const wo = await workOrderRepository.createWithGroups({
    wo_number,
    customer,
    created_by,
    groups: await resolveGroupTargetsAll(groups),
    items,
    revision: normalizedRevision,
  });
  await auditService.log({
    user_id: created_by,
    action: 'WORK_ORDER_CREATED',
    entity_type: 'WORK_ORDER',
    entity_id: wo.id,
    work_order_id: wo.id,
    details: { wo_number: wo.wo_number, revision: wo.revision, group_count: wo.groups.length, item_count: (wo.items||[]).length },
    ip_address,
  });
  const analysis = await lifecycle.analyzeQuietly(wo.id, { user_id: created_by, roles, ip_address });
  return { ...wo, revised: false, analysis: analysis?.summary || null };
};

const deleteWorkOrder = async (id, { user_id, ip_address }) => {
  const wo = await workOrderRepository.findById(id);
  if (!wo) {
    throw new ApiError(404, 'Work order not found');
  }

  const deleted = await workOrderRepository.remove(id);
  if (!deleted) {
    throw new ApiError(404, 'Work order not found');
  }

  // Log after the delete and without work_order_id: the FK would reject the deleted row.
  await auditService.log({
    user_id,
    action: 'WORK_ORDER_DELETED',
    entity_type: 'WORK_ORDER',
    entity_id: id,
    details: { wo_number: wo.wo_number, revision: wo.revision, status: wo.status },
    ip_address,
  });
  return { id, wo_number: wo.wo_number };
};

const updateWorkOrderNotes = async (id, { notes, user_id, roles, ip_address }) => {
  const existing = await workOrderRepository.findById(id);
  if (!existing) {
    throw new ApiError(404, 'Work order not found');
  }
  await verifyAssignedCoder(existing, user_id, roles || []);
  const wo = await workOrderRepository.update(id, { notes });
  await auditService.log({
    user_id,
    action: 'WORK_ORDER_NOTE_UPDATED',
    entity_type: 'WORK_ORDER',
    entity_id: wo.id,
    work_order_id: wo.id,
    details: { wo_number: wo.wo_number },
    ip_address,
  });
  return wo;
};

const updateWorkOrderFirmware = async (id, { firmware_name, firmware_version, user_id, roles, ip_address }) => {
  const existing = await workOrderRepository.findById(id);
  if (!existing) throw new ApiError(404, 'Work order not found');
  const userRoles = roles || [];
  if (!userRoles.includes('ADMIN')) await verifyAssignedCoder(existing, user_id, userRoles);
  if (['PRODUCTION', 'READY_TO_CLOSE', 'COMPLETED'].includes(existing.status)) {
    throw new ApiError(400, 'Firmware details cannot be changed after production starts');
  }

  const name = firmware_name.trim().toUpperCase();
  const versionCode = firmware_version.trim().toUpperCase();
  const firmware = await complexityRepository.upsertFirmwareVersion({ name, versionCode });
  await workOrderRepository.updateFirmwareVersion(id, firmware.id);
  const updated = await workOrderRepository.findById(id);
  await auditService.log({
    user_id,
    action: 'WORK_ORDER_FIRMWARE_UPDATED',
    entity_type: 'WORK_ORDER',
    entity_id: updated.id,
    work_order_id: updated.id,
    details: {
      wo_number: updated.wo_number,
      firmware_name: firmware.name,
      firmware_version: firmware.version_code,
      previous_firmware_version_id: existing.firmware_version_id,
      firmware_version_id: firmware.id,
    },
    ip_address,
  });
  await workOrderRepository.enqueueEmailUpdate(id);
  return updated;
};

const assignWorkOrderCoder = async (id, { coder_id, user_id, ip_address }) => {
  const existing = await workOrderRepository.findById(id);
  if (!existing) {
    throw new ApiError(404, 'Work order not found');
  }
  const coderId = coder_id == null || coder_id === '' ? null : Number(coder_id);
  if (coderId != null && !Number.isInteger(coderId)) {
    throw new ApiError(422, 'coder_id must be an integer or null', ['coder_id']);
  }
  if (coderId != null) {
    const coder = await userRepository.findUserWithRolesById(coderId);
    if (!coder) throw new ApiError(404, 'Coder not found');
    if (!coder.is_active) throw new ApiError(400, 'User is deactivated');
    if (!(coder.roles || []).includes('CODER')) throw new ApiError(400, 'User does not have the CODER role');
  }
  const wo = await grantStatusRepository.assignCoder(id, coderId);
  await auditService.log({
    user_id,
    action: coderId == null ? 'WORK_ORDER_UNASSIGNED' : 'WORK_ORDER_ASSIGNED',
    entity_type: 'WORK_ORDER',
    entity_id: wo.id,
    work_order_id: wo.id,
    details: { wo_number: wo.wo_number, from: existing.assigned_coder_id, to: coderId },
    ip_address,
  });

  if (coderId == null) {
    await grantStatusRepository.setEstimatedCompletion(id, null);
    return { ...wo, assigned_at: null, estimated_completion_date: null };
  }

  const estimatedCompletionDate = await dateService.recalculateEta(id);
  if (existing.assigned_coder_id == null) {
    await workOrderRepository.enqueueEmailUpdate(id);
  }
  return { ...wo, estimated_completion_date: estimatedCompletionDate };
};

module.exports = {
  listWorkOrders,
  listCoderReviewQueue,
  listPendingReviewQueue,
  getWorkOrder,
  createWorkOrder,
  deleteWorkOrder,
  updateWorkOrderNotes,
  updateWorkOrderFirmware,
  assignWorkOrderCoder,
};
