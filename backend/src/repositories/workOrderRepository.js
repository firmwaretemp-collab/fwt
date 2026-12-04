const pool = require('../config/db');
const EMAIL_UPDATE_DEBOUNCE_MINUTES = 2;
const EMAIL_SEND_WINDOW_SECONDS = 60;
const EMAIL_SEND_MAX_PER_WINDOW = 5;
const EMAIL_IMPORT_COOLDOWN_MINUTES = 5;
const EMAIL_SEND_LIMITER_LOCK = 84192001;
const EMAIL_IMPORT_LOCK = 84192002;

//work orders
const findAll = async ({ page = 1, limit = 15, search = '', status = '', machineModelCode = '', complexity = '', classificationStatus = '', from = '', to = '' } = {}) => {
  const params = [];
  const conditions = [];

  if (status && status !== 'ALL') {
    params.push(status);
    conditions.push(`wo.status = $${params.length}`);
  }
  if (machineModelCode && machineModelCode !== 'ALL') {
    params.push(machineModelCode);
    conditions.push(`EXISTS (
      SELECT 1 FROM work_order_groups wmg
      JOIN machine_model mmg ON mmg.id = wmg.machine_model_id
      WHERE wmg.work_order_id = wo.id AND mmg.model_code = $${params.length}
    )`);
  }
  if (complexity && complexity !== 'ALL') {
    params.push(complexity);
    conditions.push(`EXISTS (
      SELECT 1 FROM work_order_items wci
      JOIN classifications cci ON cci.work_order_item_id = wci.id
      JOIN complexity_levels clci ON clci.id = cci.complexity_level_id
      WHERE wci.work_order_id = wo.id AND clci.code = $${params.length}
    )`);
  }
  if (classificationStatus && classificationStatus !== 'ALL') {
    params.push(classificationStatus);
    conditions.push(`EXISTS (
      SELECT 1 FROM work_order_items wci
      JOIN classifications cci ON cci.work_order_item_id = wci.id
      WHERE wci.work_order_id = wo.id AND cci.status = $${params.length}
    )`);
  }
  if (from) {
    params.push(from);
    conditions.push(`wo.created_at >= $${params.length}::date`);
  }
  if (to) {
    params.push(to);
    conditions.push(`wo.created_at < $${params.length}::date + INTERVAL '1 day'`);
  }
  const term = typeof search === 'string' ? search.trim() : '';
  if (term) {
    params.push(`%${term}%`);
    const p = params.length;
    conditions.push(`(wo.wo_number ILIKE $${p} OR wo.title ILIKE $${p} OR wo.customer ILIKE $${p}
       OR u.full_name ILIKE $${p}
       OR EXISTS (
         SELECT 1 FROM work_order_groups gx
         LEFT JOIN machine_model mmx ON mmx.id = gx.machine_model_id
         WHERE gx.work_order_id = wo.id AND mmx.model_code ILIKE $${p}
       ))`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  params.push(limit, (page - 1) * limit);
  const limitIdx = params.length - 1;
  const offsetIdx = params.length;

  const result = await pool.query(
    /* wo relation with model and version has to be deleted because it would interfere the classification.
     added new relation: to groupWO to get and store ids*/
    `SELECT wo.id, wo.wo_number, wo.title, wo.customer, wo.status,
            wo.revision, wo.created_by, wo.assigned_coder_id, wo.created_at, wo.updated_at,
             wo.assigned_at, wo.estimated_completion_date, wo.firmware_version_id,
            u.full_name AS created_by_name,
            COUNT(woi.id)::int AS item_count,
            COALESCE(MAX(COALESCE(ie.total_hours, 0)), 0) AS total_estimated_hours,
            (SELECT COUNT(*)::int
             FROM work_order_items woi2
             JOIN classifications c2 ON c2.work_order_item_id = woi2.id
             WHERE woi2.work_order_id = wo.id AND c2.status = 'CODER_REVIEW'
            ) AS open_count,
            (SELECT COUNT(*)::int
             FROM work_order_items woi2
             JOIN classifications c2 ON c2.work_order_item_id = woi2.id
             WHERE woi2.work_order_id = wo.id AND c2.status IN ('CLASSIFIED', 'NON_FIRMWARE')
            ) AS done_count,
            GREATEST(
              wo.updated_at,
              (SELECT MAX(woi2.updated_at) FROM work_order_items woi2 WHERE woi2.work_order_id = wo.id),
              (SELECT MAX(c2.updated_at)
               FROM classifications c2
               JOIN work_order_items woi2 ON woi2.id = c2.work_order_item_id
               WHERE woi2.work_order_id = wo.id),
              (SELECT MAX(pt.updated_at) FROM production_tasks pt WHERE pt.work_order_id = wo.id)
            ) AS last_activity,
            (SELECT string_agg(g.label, '; ')
             FROM (
               SELECT DISTINCT CONCAT_WS(' ', mm.model_code) AS label
               FROM work_order_groups g
               LEFT JOIN machine_model mm ON mm.id = g.machine_model_id
               WHERE g.work_order_id = wo.id
             ) g
            ) AS group_summary,
            COUNT(*) OVER ()::int AS total
     FROM work_orders wo
     LEFT JOIN users u ON u.id = wo.created_by
     LEFT JOIN work_order_items woi ON woi.work_order_id = wo.id
     LEFT JOIN item_estimations ie ON ie.work_order_item_id = woi.id
     ${where}
     GROUP BY wo.id, u.full_name
     ORDER BY wo.created_at DESC, wo.id DESC
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`
    , params
  );
  return { items: result.rows, total: result.rows[0] ? result.rows[0].total : 0 };
};

const findById = async (id) => {
  const result = await pool.query(
    `SELECT wo.id, wo.wo_number, wo.title, wo.customer, wo.status, wo.notes,
            wo.revision, wo.created_by, wo.assigned_coder_id, wo.created_at, wo.updated_at,
             wo.assigned_at, wo.estimated_completion_date, wo.firmware_version_id,
             fv.name as firmware_name, fv.version_code as firmware_version,
            u.full_name AS created_by_name, assigned.full_name as assigned_coder_name,
             COALESCE((SELECT MAX(COALESCE(ie.total_hours, 0))
                       FROM work_order_items woi
                       JOIN item_estimations ie ON ie.work_order_item_id = woi.id
                       WHERE woi.work_order_id = wo.id), 0) AS total_estimated_hours
     FROM work_orders wo
     LEFT JOIN users u ON u.id = wo.created_by
     left join users assigned on assigned.id = wo.assigned_coder_id
     left join complexity_level_firmware_names fv ON fv.id = wo.firmware_version_id
     WHERE wo.id = $1`,
    [id]
  );
  return result.rows[0] || null;
};

const findByWoNumber = async (woNumber) => {
  const result = await pool.query(
    `SELECT id, wo_number, status, revision, created_by FROM work_orders WHERE wo_number = $1`,
    [woNumber]
  );
  return result.rows[0] || null;
};

// Shared SELECT for the coder review queue (assist/suggestion fields included).
const REVIEW_QUEUE_SQL = `
    SELECT woi.id AS item_id, woi.work_order_id, woi.work_order_group_id, woi.item_number, woi.title,
            wo.wo_number, wo.title AS work_order_title, wo.revision,
            fv.name AS work_order_firmware_name,
            fv.version_code AS work_order_firmware_version,
            (SELECT string_agg(DISTINCT mm2.model_code, '; ')
               FROM work_order_groups g2
               LEFT JOIN machine_model mm2 ON mm2.id = g2.machine_model_id
              WHERE g2.work_order_id = woi.work_order_id) AS machine_model_code,
            
            c.classification_reason, c.status, c.created_at, c.reviewed_at, c.reviewed_by,
            c.assist_kb_id, c.assist_kb_code, c.assist_match_score, c.assist_semantic_margin,
            c.assist_complexity_level_id, c.assist_fw_related, c.assist_response,
            c.review_reason, c.assist_blocked_reason,
            kb_s.title AS assist_kb_title,
            kb_s.confidence_score AS assist_kb_confidence_score,
            wo.assigned_coder_id,
            assigned.full_name AS assigned_coder_name,
            reviewer.full_name AS reviewed_by_name,
            COUNT(*) OVER ()::int AS total
     FROM work_order_items woi
     JOIN work_orders wo ON wo.id = woi.work_order_id
     JOIN classifications c ON c.work_order_item_id = woi.id
     LEFT JOIN kb_items kb_s ON kb_s.id = c.assist_kb_id
     LEFT JOIN users assigned ON assigned.id = wo.assigned_coder_id
     LEFT JOIN users reviewer ON reviewer.id = c.reviewed_by
     LEFT JOIN complexity_level_firmware_names fv ON fv.id = wo.firmware_version_id
`;

// PM pending-review view: actual classification level, no assist/suggestion payload.
const PENDING_REVIEW_SQL = `
    SELECT woi.id AS item_id, woi.work_order_id, woi.item_number, woi.title,
            wo.wo_number,
            fv.name AS work_order_firmware_name,
            fv.version_code AS work_order_firmware_version,
            (SELECT string_agg(DISTINCT mm2.model_code, '; ')
               FROM work_order_groups g2
               LEFT JOIN machine_model mm2 ON mm2.id = g2.machine_model_id
              WHERE g2.work_order_id = woi.work_order_id) AS machine_model_code,
            c.status, c.created_at, c.reviewed_at,
            c.complexity_level_id, cl.code AS complexity_code, cl.name AS complexity_name,
            assigned.full_name AS assigned_coder_name,
            reviewer.full_name AS reviewed_by_name,
            COUNT(*) OVER ()::int AS total
     FROM work_order_items woi
     JOIN work_orders wo ON wo.id = woi.work_order_id
     JOIN classifications c ON c.work_order_item_id = woi.id
     LEFT JOIN complexity_levels cl ON cl.id = c.complexity_level_id
     LEFT JOIN users assigned ON assigned.id = wo.assigned_coder_id
     LEFT JOIN users reviewer ON reviewer.id = c.reviewed_by
     LEFT JOIN complexity_level_firmware_names fv ON fv.id = wo.firmware_version_id
`;

const findCoderReviewQueue = async ({ page = 1, limit = 15 } = {}) => {
  const result = await pool.query(
    `${REVIEW_QUEUE_SQL}
     WHERE c.status = 'CODER_REVIEW'
     ORDER BY c.created_at ASC, wo.id, woi.item_number
     LIMIT $1 OFFSET $2`, [limit, (page - 1) * limit]
  );
  return { items: result.rows, total: result.rows[0] ? result.rows[0].total : 0 };
};

// PM view: items still waiting for a coder review plus the ones already reviewed.
const findPendingReviewQueue = async ({
  page = 1,
  limit = 15,
  wo = '',
  firmwareVersion = '',
} = {}) => {
  const conditions = ["c.status IN ('CODER_REVIEW', 'CLASSIFIED', 'NON_FIRMWARE')"];
  const params = [];

  if (wo) {
    params.push(`%${wo}%`);
    conditions.push(`(wo.wo_number ILIKE $${params.length} OR fv.name ILIKE $${params.length})`);
  }
  if (firmwareVersion) {
    params.push(firmwareVersion);
    conditions.push(`lower(fv.version_code) = lower($${params.length})`);
  }

  params.push(limit, (page - 1) * limit);

  const result = await pool.query(
    `${PENDING_REVIEW_SQL}
     WHERE ${conditions.join(' AND ')}
     ORDER BY (c.status = 'CODER_REVIEW') DESC, c.created_at ASC, wo.id, woi.item_number
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return { items: result.rows, total: result.rows[0] ? result.rows[0].total : 0 };
};

const createWithGroups = async ({ wo_number, customer, created_by, groups, items, revision = 0 }) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const woResult = await client.query(
      `INSERT INTO work_orders (wo_number, customer, created_by, revision, status)
       VALUES ($1, $2, $3, $4, 'ANALYZED')
       RETURNING *`,
      [wo_number, customer, created_by, revision]
    );
    const wo = woResult.rows[0];

    const createdGroups = [];
    for (const group of groups || []) {
      const groupResult = await client.query(
        `INSERT INTO work_order_groups (work_order_id, machine_model_id, serial_number)
         VALUES ($1, $2, $3)
         RETURNING *`,
        [wo.id, group.machine_model_id, group.serial_number || null]
      );
      createdGroups.push(groupResult.rows[0]);
    }

    const createdItems = [];
    const usedNumbers = [];
    for (const item of items || []) {
      let { item_number } = item;
      if (!item_number) {
        let idx = 1;
        do {
          item_number = `${idx}`;
          idx += 1;
        } while (usedNumbers.includes(item_number));
      }
      usedNumbers.push(item_number);
      const itemResult = await client.query(
        `INSERT INTO work_order_items (work_order_id, work_order_group_id, item_number, title, quantity)
         VALUES ($1, NULL, $2, $3, $4)
         RETURNING *`,
        [wo.id, item_number, item.title, item.quantity || 1]
      );
      createdItems.push(itemResult.rows[0]);
    }

    await client.query('COMMIT');
    return { ...wo, groups: createdGroups, items: createdItems };
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      const { ApiError } = require('../middleware/errorHandler');
      if (err.constraint === 'work_orders_wo_number_key') {
        throw new ApiError(409, 'A work order with this number already exists');
      }
      throw new ApiError(409, 'A group with this model/serial number already exists on the work order');
    }
    throw err;
  } finally {
    client.release();
  }
};

const reviseWithGroups = async ({ id, customer, groups, items, revision }) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const locked = await client.query(
      'SELECT id, wo_number, status, revision FROM work_orders WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (locked.rows.length === 0) {
      const { ApiError } = require('../middleware/errorHandler');
      throw new ApiError(404, 'Work order not found');
    }

    // ponytail: status gate lives under the row lock so two concurrent uploads
    // can't both rewrite a finalized WO. Same WO number always overwrites.
    const current = locked.rows[0];
    if (revision <= Number(current.revision)) {
      const { ApiError } = require('../middleware/errorHandler');
      throw new ApiError(
        409,
        `Uploaded revision ${revision} must be newer than current revision ${current.revision}`,
        [],
        {
          code: 'WO_REVISION_NOT_NEWER',
          uploaded_revision: revision,
          existing_revision: Number(current.revision),
        }
      );
    }
    const LOCKED_WO_STATUSES = ['FINALIZED', 'PRODUCTION', 'READY_TO_CLOSE', 'COMPLETED'];
    if (LOCKED_WO_STATUSES.includes(current.status)) {
      const { ApiError } = require('../middleware/errorHandler');
      throw new ApiError(409, `Work order ${current.wo_number} is ${current.status} and can no longer be revised`);
    }

    const woResult = await client.query(
      `UPDATE work_orders
       SET customer = $2, revision = $3, status = 'ANALYZED',
       completion_email_sent_at = NULL,
       firmware_version_id = NULL,
       updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, customer, revision]
    );
    const wo = woResult.rows[0];

    await client.query('DELETE FROM production_tasks WHERE work_order_id = $1', [id]);
    await client.query('DELETE FROM work_order_items WHERE work_order_id = $1', [id]);
    await client.query('DELETE FROM work_order_groups WHERE work_order_id = $1', [id]);

    const createdGroups = [];
    for (const group of groups || []) {
      const groupResult = await client.query(
        `INSERT INTO work_order_groups (work_order_id, machine_model_id, serial_number)
         VALUES ($1, $2, $3)
         RETURNING *`,
        [id, group.machine_model_id, group.serial_number || null]
      );
      createdGroups.push(groupResult.rows[0]);
    }

    const createdItems = [];
    const usedNumbers = [];
    for (const item of items || []) {
      let { item_number } = item;
      if (!item_number) {
        let idx = 1;
        do {
          item_number = `${idx}`;
          idx += 1;
        } while (usedNumbers.includes(item_number));
      }
      usedNumbers.push(item_number);
      const itemResult = await client.query(
        `INSERT INTO work_order_items (work_order_id, work_order_group_id, item_number, title, quantity)
         VALUES ($1, NULL, $2, $3, $4)
         RETURNING *`,
        [id, item_number, item.title, item.quantity || 1]
      );
      createdItems.push(itemResult.rows[0]);
    }

    await client.query('COMMIT');
    return { ...wo, groups: createdGroups, items: createdItems, previous_revision: Number(current.revision) };
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      const { ApiError } = require('../middleware/errorHandler');
      throw new ApiError(409, 'A group with this model/serial number already exists on the work order');
    }
    throw err;
  } finally {
    client.release();
  }
};

const update = async (id, { title, customer, status, notes }) => {
  const result = await pool.query(
    `UPDATE work_orders
     SET title = COALESCE($2, title),
         customer = COALESCE($3, customer),
         status = COALESCE($4, status),
         notes = COALESCE($5, notes),
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [id, title, customer, status, notes]
  );
  return result.rows[0] || null;
};

// Cascades to groups, items, classifications, estimations, tasks, documents, comments, access.
const remove = async (id) => {
  const result = await pool.query(
    `DELETE FROM work_orders WHERE id = $1 RETURNING wo_number`,
    [id]
  );
  return result.rows[0] || null;
};
// ---------- Work Order Groups ----------
const findGroupsByWorkOrderId = async (workOrderId) => {
  const result = await pool.query(
    `SELECT g.id, g.work_order_id, g.machine_model_id,
            g.serial_number, g.created_at, g.updated_at,
            mm.model_code AS machine_model_code, mm.name AS machine_model_name,
            (SELECT COUNT(*)::int FROM work_order_items woi WHERE woi.work_order_group_id = g.id) AS item_count
     FROM work_order_groups g
     LEFT JOIN machine_model mm ON mm.id = g.machine_model_id
     WHERE g.work_order_id = $1
     ORDER BY g.id`,
    [workOrderId]
  );
  return result.rows;
};

const findGroupById = async (id, workOrderId) => {
  const result = await pool.query(
    `SELECT * FROM work_order_groups WHERE id = $1 AND work_order_id = $2`,
    [id, workOrderId]
  );
  return result.rows[0] || null;
};

const createGroup = async ({ work_order_id, machine_model_id, serial_number }) => {
  try {
    const result = await pool.query(
      `INSERT INTO work_order_groups (work_order_id, machine_model_id, serial_number)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [work_order_id, machine_model_id, serial_number || null]
    );
    return result.rows[0];
  } catch (err) {
    if (err.code === '23505') {
      const { ApiError } = require('../middleware/errorHandler');
      throw new ApiError(409, 'This group (model/serial number) already exists on the work order');
    }
    throw err;
  }
};

const updateGroup = async (id, workOrderId, { machine_model_id, serial_number }) => {
  const result = await pool.query(
    `UPDATE work_order_groups
     SET machine_model_id = $3,
         serial_number = $4,
         updated_at = NOW()
     WHERE id = $1 AND work_order_id = $2
     RETURNING *`,
    [id, workOrderId, machine_model_id, serial_number || null]
  );
  return result.rows[0] || null;
};

const deleteGroup = async (id, workOrderId) => {
  const result = await pool.query(
    `DELETE FROM work_order_groups WHERE id = $1 AND work_order_id = $2 RETURNING id`,
    [id, workOrderId]
  );
  return result.rows[0] || null;
};

const countItemsByGroupId = async (groupId) => {
  const result = await pool.query(
    `SELECT COUNT(*)::int AS count FROM work_order_items WHERE work_order_group_id = $1`,
    [groupId]
  );
  return result.rows[0].count;
};

const findItemNumbersByGroupId = async (groupId) => {
  const result = await pool.query(
    `SELECT item_number FROM work_order_items WHERE work_order_group_id = $1`,
    [groupId]
  );
  return result.rows.map((r) => r.item_number);
};

const findItemNumbersByWorkOrderId = async (workOrderId) => {
  const result = await pool.query(
    `SELECT item_number FROM work_order_items WHERE work_order_id = $1`,
    [workOrderId]
  );
  return result.rows.map((r) => r.item_number);
};

const countCoderReviewRemainingByWorkOrderId = async (workOrderId) => {
  const result = await pool.query(
    `SELECT COUNT(*)::int AS cnt
     FROM work_order_items woi
     JOIN classifications c ON c.work_order_item_id = woi.id
     WHERE woi.work_order_id = $1
       AND c.status = 'CODER_REVIEW'`,
    [workOrderId]
  );
  return result.rows[0]?.cnt || 0;
};

const areAllItemsNonFirmware = async (workOrderId) => {
  const result = await pool.query(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (
              WHERE c.id IS NULL
                 OR c.status NOT IN ('CLASSIFIED', 'NON_FIRMWARE')
                 OR c.fw_related IS DISTINCT FROM FALSE
            )::int AS not_ready
     FROM work_order_items woi
     LEFT JOIN classifications c ON c.work_order_item_id = woi.id
     WHERE woi.work_order_id = $1`,
    [workOrderId]
  );
  return result.rows[0].total > 0 && result.rows[0].not_ready === 0;
};

const getClassificationEmailGate = async (workOrderId) => {
  const result = await pool.query(
    `SELECT wo.status, wo.assigned_coder_id,
            wo.estimated_completion_date::text AS estimated_completion_date,
            COUNT(woi.id)::int AS item_count,
            COUNT(*) FILTER (
              WHERE woi.id IS NOT NULL AND (
                c.id IS NULL OR c.status NOT IN ('CLASSIFIED', 'NON_FIRMWARE')
              )
            )::int AS unclassified_count,
            COUNT(*) FILTER (WHERE c.status = 'CODER_REVIEW')::int AS review_count,
            COUNT(*) FILTER (WHERE c.fw_related IS TRUE)::int AS firmware_count,
            COUNT(*) FILTER (WHERE c.fw_related IS DISTINCT FROM FALSE)::int AS firmware_or_unknown_count,
            fw.name AS firmware_name,
            fw.version_code AS firmware_version
     FROM work_orders wo
     LEFT JOIN work_order_items woi ON woi.work_order_id = wo.id
     LEFT JOIN classifications c ON c.work_order_item_id = woi.id
     LEFT JOIN complexity_level_firmware_names fw ON fw.id = wo.firmware_version_id
     WHERE wo.id = $1
     GROUP BY wo.id, fw.id`,
    [workOrderId]
  );
  const row = result.rows[0];
  if (!row) return { allowed: false, reasons: ['work_order_not_found'] };

  const reasons = [];
  if (!['ANALYZED', 'FINALIZED', 'PRODUCTION', 'READY_TO_CLOSE', 'COMPLETED'].includes(row.status)) {
    reasons.push('unsupported_status');
  }
  if (row.item_count === 0) reasons.push('no_items');
  if (row.unclassified_count > 0) reasons.push('items_not_finally_classified');
  if (row.review_count > 0) reasons.push('items_waiting_coder_review');
  if (row.firmware_or_unknown_count > 0) {
    if (row.assigned_coder_id == null) reasons.push('firmware_items_need_assigned_coder');
    if (!row.estimated_completion_date) reasons.push('firmware_items_need_estimated_completion_date');
  }
  if (row.firmware_count > 0) {
    if (!row.firmware_name?.trim() || !row.firmware_version?.trim()) {
      reasons.push('firmware_name_or_version_missing');
    }
  }

  return {
    allowed: reasons.length === 0,
    reasons,
    details: {
      status: row.status,
      assignedCoderId: row.assigned_coder_id,
      estimatedCompletionDate: row.estimated_completion_date,
      itemCount: row.item_count,
      unclassifiedCount: row.unclassified_count,
      reviewCount: row.review_count,
      firmwareCount: row.firmware_count,
      firmwareOrUnknownCount: row.firmware_or_unknown_count,
      hasFirmwareName: Boolean(row.firmware_name?.trim()),
      hasFirmwareVersion: Boolean(row.firmware_version?.trim()),
    },
  };
};

const canSendClassificationEmail = async (workOrderId) =>
  (await getClassificationEmailGate(workOrderId)).allowed;

const findClassificationEmailDataByWorkOrderId = async (workOrderId) => {
  const wo = await pool.query(
    `SELECT wo.id, wo.wo_number, wo.customer,
     wo.created_by, wo.estimated_completion_date::text AS estimated_completion_date,
     wo.status, wo.assigned_coder_id,
     wo.completion_email_sent_at::text AS completion_email_sent_at,
     fv.name AS firmware_name, fv.version_code AS firmware_version,
            u.email AS created_by_email, u.full_name AS created_by_name
     FROM work_orders wo
     LEFT JOIN users u ON u.id = wo.created_by
     LEFT JOIN complexity_level_firmware_names fv ON fv.id = wo.firmware_version_id
     WHERE wo.id = $1`,
    [workOrderId]
  );
  const items = await pool.query(
    `SELECT woi.item_number, woi.title,
            c.fw_related, c.complexity_level_id,
            cl.code AS complexity_code, cl.name AS complexity_name
     FROM work_order_items woi
     JOIN classifications c ON c.work_order_item_id = woi.id
     LEFT JOIN complexity_levels cl ON cl.id = c.complexity_level_id
     WHERE woi.work_order_id = $1
     ORDER BY woi.item_number`,
    [workOrderId]
  );
  return { workOrder: wo.rows[0] || null, items: items.rows };
};

const updateFirmwareVersion = async (workOrderId, firmwareVersionId) => {
  const result = await pool.query(
    `UPDATE work_orders SET firmware_version_id = $2
     WHERE id = $1
     RETURNING id`,
    [workOrderId, firmwareVersionId]
  );
  return result.rows[0] || null;
};

const ensureEmailUpdateQueueTable = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS work_order_email_update_queue (
      work_order_id INT PRIMARY KEY REFERENCES work_orders(id) ON DELETE CASCADE,
      generation INT NOT NULL DEFAULT 1,
      sent_generation INT NOT NULL DEFAULT 0,
      due_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '5 minutes'),
      attempts INT NOT NULL DEFAULT 0,
      locked_until TIMESTAMPTZ,
      last_error TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK (generation >= sent_generation)
    );
    CREATE INDEX IF NOT EXISTS idx_wo_email_update_due
      ON work_order_email_update_queue (due_at)
      WHERE generation > sent_generation;
    CREATE TABLE IF NOT EXISTS email_send_rate_events (
      id BIGSERIAL PRIMARY KEY,
      attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_email_send_rate_events_attempted_at
      ON email_send_rate_events (attempted_at);
    CREATE TABLE IF NOT EXISTS email_import_control (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      last_started_at TIMESTAMPTZ
    );
    INSERT INTO email_import_control (id, last_started_at)
    VALUES (1, NULL)
    ON CONFLICT (id) DO NOTHING;
  `);
};

const tryAcquireEmailSendSlot = async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [EMAIL_SEND_LIMITER_LOCK]);
    await client.query(
      `DELETE FROM email_send_rate_events
       WHERE attempted_at <= NOW() - ($1 * INTERVAL '1 second')`,
      [EMAIL_SEND_WINDOW_SECONDS]
    );
    const usage = await client.query(
      `SELECT COUNT(*)::int AS count, MIN(attempted_at) AS oldest
       FROM email_send_rate_events
       WHERE attempted_at > NOW() - ($1 * INTERVAL '1 second')`,
      [EMAIL_SEND_WINDOW_SECONDS]
    );
    const { count, oldest } = usage.rows[0];
    if (count >= EMAIL_SEND_MAX_PER_WINDOW) {
      await client.query('COMMIT');
      return {
        allowed: false,
        retryAt: new Date(new Date(oldest).getTime() + EMAIL_SEND_WINDOW_SECONDS * 1000),
        limit: EMAIL_SEND_MAX_PER_WINDOW,
        windowSeconds: EMAIL_SEND_WINDOW_SECONDS,
      };
    }
    const inserted = await client.query(
      `INSERT INTO email_send_rate_events (attempted_at) VALUES (NOW()) RETURNING attempted_at`
    );
    await client.query('COMMIT');
    return {
      allowed: true,
      slotAt: inserted.rows[0].attempted_at,
      limit: EMAIL_SEND_MAX_PER_WINDOW,
      windowSeconds: EMAIL_SEND_WINDOW_SECONDS,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
};

const acquireGmailImportLease = async () => {
  const client = await pool.connect();
  try {
    const lock = await client.query('SELECT pg_try_advisory_lock($1) AS acquired', [EMAIL_IMPORT_LOCK]);
    if (!lock.rows[0].acquired) {
      client.release();
      return { acquired: false, reason: 'already_running' };
    }

    const control = await client.query(
      `SELECT last_started_at,
              (last_started_at IS NOT NULL AND last_started_at > NOW() - ($1 * INTERVAL '1 minute')) AS cooling_down,
              GREATEST(0, CEIL(EXTRACT(EPOCH FROM (last_started_at + ($1 * INTERVAL '1 minute') - NOW())))::int) AS retry_after_seconds
       FROM email_import_control
       WHERE id = 1`,
      [EMAIL_IMPORT_COOLDOWN_MINUTES]
    );
    if (control.rows[0]?.cooling_down) {
      const { last_started_at, retry_after_seconds } = control.rows[0];
      await client.query('SELECT pg_advisory_unlock($1)', [EMAIL_IMPORT_LOCK]);
      client.release();
      return {
        acquired: false,
        reason: 'cooldown',
        retryAfterSeconds: retry_after_seconds,
        lastStartedAt: last_started_at,
      };
    }

    const started = await client.query(
      `UPDATE email_import_control SET last_started_at = NOW()
       WHERE id = 1 RETURNING last_started_at`
    );
    return {
      acquired: true,
      client,
      startedAt: started.rows[0].last_started_at,
      cooldownMinutes: EMAIL_IMPORT_COOLDOWN_MINUTES,
    };
  } catch (error) {
    await client.query('SELECT pg_advisory_unlock($1)', [EMAIL_IMPORT_LOCK]).catch(() => {});
    client.release();
    throw error;
  }
};

const releaseGmailImportLease = async (client) => {
  if (!client) return;
  try {
    await client.query('SELECT pg_advisory_unlock($1)', [EMAIL_IMPORT_LOCK]);
  } finally {
    client.release();
  }
};

const enqueueEmailUpdate = async (workOrderId) => {
  const result = await pool.query(
    `INSERT INTO work_order_email_update_queue (work_order_id, generation, sent_generation, due_at)
     VALUES ($1, 1, 0, NOW() + ($2 * INTERVAL '1 minute'))
     ON CONFLICT (work_order_id)
     DO UPDATE SET generation = work_order_email_update_queue.generation + 1,
                   due_at = NOW() + ($2 * INTERVAL '1 minute'),
                   attempts = 0, last_error = NULL, updated_at = NOW()
     RETURNING generation, sent_generation, due_at`,
    [workOrderId, EMAIL_UPDATE_DEBOUNCE_MINUTES]
  );
  const scheduled = result.rows[0];
  console.log('[WO EMAIL QUEUE] job enqueued/rescheduled', {
    workOrderId,
    generation: scheduled.generation,
    sentGeneration: scheduled.sent_generation,
    dueAt: scheduled.due_at,
    debounceMinutes: EMAIL_UPDATE_DEBOUNCE_MINUTES,
  });
};

const claimDueEmailUpdates = async (limit = 20) => {
  const result = await pool.query(
    `WITH due AS (
       SELECT work_order_id
       FROM work_order_email_update_queue
       WHERE generation > sent_generation
         AND due_at <= NOW()
         AND (locked_until IS NULL OR locked_until < NOW())
       ORDER BY due_at ASC
       LIMIT $1
         FOR UPDATE SKIP LOCKED
     )
     UPDATE work_order_email_update_queue q
        SET locked_until = NOW() + INTERVAL '10 minutes',
            attempts = attempts + 1,
            updated_at = NOW()
       FROM due
      WHERE q.work_order_id = due.work_order_id
      RETURNING q.work_order_id, q.generation, q.attempts, q.due_at`,
    [limit]
  );
  return result.rows;
};

const markEmailUpdateSent = async (workOrderId, generation) => {
  await pool.query(
    `UPDATE work_order_email_update_queue
        SET sent_generation = GREATEST(sent_generation, $2),
            due_at = CASE WHEN generation <= $2 THEN NOW() ELSE due_at END,
            locked_until = NULL, last_error = NULL, updated_at = NOW()
      WHERE work_order_id = $1`,
    [workOrderId, generation]
  );
};

const deferEmailUpdate = async (workOrderId, delayMinutes = 2, reason = null) => {
  await pool.query(
    `UPDATE work_order_email_update_queue
        SET due_at = NOW() + ($2 * INTERVAL '1 minute'),
            locked_until = NULL, last_error = $3, updated_at = NOW()
      WHERE work_order_id = $1`,
    [workOrderId, delayMinutes, reason]
  );
};

const deferEmailUpdateUntil = async (workOrderId, retryAt, reason = null) => {
  await pool.query(
    `UPDATE work_order_email_update_queue
        SET due_at = $2::timestamptz,
            locked_until = NULL, last_error = $3, updated_at = NOW()
      WHERE work_order_id = $1`,
    [workOrderId, retryAt, String(reason || 'Email send rate limit reached').slice(0, 2000)]
  );
};

const retryEmailUpdate = async (workOrderId, attempts, reason) => {
  const delaySeconds = Math.min(3600, 30 * (2 ** Math.min(Math.max(attempts - 1, 0), 7)));
  await pool.query(
    `UPDATE work_order_email_update_queue
        SET due_at = NOW() + ($2 * INTERVAL '1 second'),
            locked_until = NULL, last_error = $3, updated_at = NOW()
      WHERE work_order_id = $1`,
    [workOrderId, delaySeconds, String(reason || 'Email update failed').slice(0, 2000)]
  );
};

const markCompletionEmailSent = async (workOrderId) => {
  await pool.query(
    `UPDATE work_orders
        SET completion_email_sent_at = COALESCE(completion_email_sent_at, NOW())
      WHERE id = $1`,
    [workOrderId]
  );
};

const getNextEmailUpdateAt = async () => {
  const result = await pool.query(
    `SELECT MIN(GREATEST(due_at, COALESCE(locked_until, NOW()))) AS next_at
     FROM work_order_email_update_queue
     WHERE generation > sent_generation`
  );
  return result.rows[0]?.next_at || null;
};

const clearNoFWItems = async (workOrderId) => {
  const result = await pool.query(
    `UPDATE work_orders wo
        SET firmware_version_id = NULL,
            updated_at = NOW()
      WHERE wo.id = $1
        AND NOT EXISTS (
          SELECT 1
          FROM work_order_items woi
          LEFT JOIN classifications c ON c.work_order_item_id = woi.id
          WHERE woi.work_order_id = wo.id
            AND (
              c.id IS NULL
              OR c.status NOT IN ('CLASSIFIED', 'NON_FIRMWARE')
              OR c.fw_related IS DISTINCT FROM FALSE
            )
        )
      RETURNING wo.id`,
    [workOrderId]
  );

  return result.rowCount > 0;
};

module.exports = {
  findAll,
  findById,
  findByWoNumber,
  findCoderReviewQueue,
  findPendingReviewQueue,
  createWithGroups,
  reviseWithGroups,
  update,
  remove,
  findGroupsByWorkOrderId,
  findGroupById,
  createGroup,
  updateGroup,
  deleteGroup,
  countItemsByGroupId,
  findItemNumbersByGroupId,
  findItemNumbersByWorkOrderId,
  countCoderReviewRemainingByWorkOrderId,
  canSendClassificationEmail,
  getClassificationEmailGate,
    areAllItemsNonFirmware,
  findClassificationEmailDataByWorkOrderId,
  updateFirmwareVersion,
  ensureEmailUpdateQueueTable,
  tryAcquireEmailSendSlot,
  acquireGmailImportLease,
  releaseGmailImportLease,
  enqueueEmailUpdate,
  claimDueEmailUpdates,
  markEmailUpdateSent,
  deferEmailUpdate,
  deferEmailUpdateUntil,
  retryEmailUpdate,
  markCompletionEmailSent,
  getNextEmailUpdateAt,
  clearNoFWItems,
};
