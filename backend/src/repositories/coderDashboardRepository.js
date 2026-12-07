const pool = require('../config/db');

const findKpis = async () => {
  const result = await pool.query(
    `SELECT
       (SELECT COUNT(*)::int
        FROM classifications c
        JOIN work_order_items woi ON woi.id = c.work_order_item_id
        JOIN work_orders wo ON wo.id = woi.work_order_id
        WHERE c.status = 'CODER_REVIEW' AND wo.status != 'FINALIZED'
       ) AS pending_count,

       (SELECT COALESCE(SUM(COALESCE(ie.total_hours, 0)), 0)::numeric
        FROM classifications c
        JOIN work_order_items woi ON woi.id = c.work_order_item_id
        JOIN work_orders wo ON wo.id = woi.work_order_id
        JOIN item_estimations ie ON ie.work_order_item_id = woi.id
        WHERE c.status = 'CODER_REVIEW' AND wo.status != 'FINALIZED' 
       ) AS pending_hours,

       (SELECT COUNT(*)::int
        FROM work_orders wo
        WHERE wo.status = 'COMPLETED'
         ) AS completed_count,
          
       (SELECT COALESCE(SUM(q.work_hours), 0)::numeric
        FROM (
          SELECT wo.id, COALESCE(MAX(ie.total_hours), 0) AS work_hours
          FROM work_orders wo
          JOIN work_order_items woi ON woi.work_order_id = wo.id
          LEFT JOIN item_estimations ie ON ie.work_order_item_id = woi.id
          WHERE wo.status = 'COMPLETED'
          GROUP BY wo.id
        ) q
       ) AS completed_hours,

       (SELECT COUNT(*)::int
        FROM classifications c
        JOIN work_order_items woi ON woi.id = c.work_order_item_id
        JOIN work_orders wo ON wo.id = woi.work_order_id
        WHERE c.status = 'CODER_REVIEW'
          AND wo.status != 'FINALIZED'
              AND c.created_at < NOW() - INTERVAL '120 hours'
       ) AS overdue_count`
  );
  return result.rows[0];
};

const findReviewQueue = async () => {
  const result = await pool.query(
    `SELECT woi.id AS item_id, woi.work_order_id, woi.work_order_group_id, woi.item_number, woi.title, woi.quantity, wo.wo_number,
            wo.title AS work_order_title,
            (SELECT string_agg(DISTINCT mm2.model_code, '; ')
               FROM work_order_groups g2
               LEFT JOIN machine_model mm2 ON mm2.id = g2.machine_model_id
              WHERE g2.work_order_id = woi.work_order_id) AS machine_model_code,
            c.classification_reason, c.confidence_score, c.status,
            c.created_at,
            cl.code AS complexity_code, cl.name AS complexity_name,
            COALESCE(COALESCE(ie.total_hours, 0), 0)::numeric AS estimated_hours
     FROM work_order_items woi
     JOIN work_orders wo ON wo.id = woi.work_order_id
     JOIN classifications c ON c.work_order_item_id = woi.id
     LEFT JOIN complexity_levels cl ON cl.id = c.complexity_level_id
     LEFT JOIN item_estimations ie ON ie.work_order_item_id = woi.id
     WHERE c.status = 'CODER_REVIEW' AND wo.status != 'FINALIZED'
      
     ORDER BY c.created_at ASC, wo.id, woi.item_number`
  );
  return result.rows;
};

const findWorkQueue = async () => {
  const result = await pool.query(
    `SELECT woi.id AS item_id, woi.work_order_id, woi.work_order_group_id, woi.item_number, woi.title,
            woi.quantity, wo.wo_number,
            wo.title AS work_order_title,
            wo.status AS work_order_status, wo.created_at AS work_order_created_at,
            (SELECT string_agg(DISTINCT mm2.model_code, '; ')
               FROM work_order_groups g2
               LEFT JOIN machine_model mm2 ON mm2.id = g2.machine_model_id
              WHERE g2.work_order_id = woi.work_order_id) AS machine_model_code,
            
            cl.code AS complexity_code, cl.name AS complexity_name,
            c.status AS classification_status, c.confidence_score,
            c.reviewed_by, c.created_at AS classification_created_at,
            COALESCE(COALESCE(ie.total_hours, 0), 0)::numeric AS estimated_hours,
            MAX(COALESCE(ie.total_hours, 0)) OVER (PARTITION BY wo.id)::numeric AS work_hours
     FROM work_order_items woi
     JOIN work_orders wo ON wo.id = woi.work_order_id
     JOIN classifications c ON c.work_order_item_id = woi.id
     LEFT JOIN complexity_levels cl ON cl.id = c.complexity_level_id
     LEFT JOIN item_estimations ie ON ie.work_order_item_id = woi.id
     WHERE wo.status != 'FINALIZED'
      
     ORDER BY wo.id, woi.item_number`
  );
  return result.rows;
};

// General view: every work order counts, not only the ones assigned to the viewer.
const WOList = ({ search, woStatus, complexity, classification, machineModelCode, dateFrom, dateTo, assignedCoderId } = {}) => {
  const conds = [];
  const params = [];
  if (assignedCoderId != null) {
    params.push(assignedCoderId);
    conds.push(`wo.assigned_coder_id = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    conds.push(`(wo.wo_number ILIKE $${params.length} OR wo.title ILIKE $${params.length} OR wo.customer ILIKE $${params.length})`);
  }
  if (woStatus && woStatus !== 'ALL') {
    params.push(woStatus);
    conds.push(`wo.status = $${params.length}`);
  }
  if (complexity && complexity !== 'ALL') {
    params.push(complexity);
    conds.push(`EXISTS (SELECT 1 FROM work_order_items wci JOIN classifications cci ON cci.work_order_item_id = wci.id 
      JOIN complexity_levels clci ON clci.id = cci.complexity_level_id 
      WHERE wci.work_order_id = wo.id AND clci.code = $${params.length})`);
  }
  if (classification && classification !== 'ALL') {
    params.push(classification);
    conds.push(`EXISTS (SELECT 1 FROM work_order_items wcc JOIN classifications ccc ON ccc.work_order_item_id = wcc.id 
      WHERE wcc.work_order_id = wo.id AND ccc.status = $${params.length})`);
  }
  if (machineModelCode && machineModelCode !== 'ALL') {
    params.push(machineModelCode);
    conds.push(`EXISTS (
      SELECT 1
      FROM work_order_groups wmg
      JOIN machine_model mmg ON mmg.id = wmg.machine_model_id
      WHERE wmg.work_order_id = wo.id AND mmg.model_code = $${params.length}
    )`);
  }
  if (dateFrom) {
    params.push(dateFrom);
    conds.push(`wo.created_at >= $${params.length}::date`);
  }
  if (dateTo) {
    params.push(dateTo);
    conds.push(`wo.created_at < ($${params.length}::date + 1)`);
  }
  return { conds, params };
};

const countWoQueue = async (opts = {}) => {
  const { conds, params } = WOList(opts);
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const result = await pool.query(`SELECT COUNT(*)::int AS count FROM work_orders wo ${where}`, params);
  return result.rows[0].count;
};

const findMachineModels = async () => {
  const result = await pool.query(`
    SELECT id, model_code AS code
    FROM machine_model
    WHERE is_active = TRUE
    ORDER BY model_code
  `);
  return result.rows;
};

const findWoQueue = async ({ page = 1, limit = 10, ...filters } = {}) => {
  const { conds, params } = WOList(filters);
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  params.push(limit);
  const limitPh = `$${params.length}`;
  params.push((page - 1) * limit);
  const offsetPh = `$${params.length}`;
  const result = await pool.query(
    `SELECT wo.id, wo.wo_number, wo.title, wo.customer, wo.status, wo.updated_at,
            wo.estimated_completion_date,
            COUNT(woi.id)::int AS item_count,
            COUNT(*) FILTER (WHERE c.status = 'CODER_REVIEW')::int AS open_count,
            COUNT(*) FILTER (WHERE c.status IN ('CLASSIFIED', 'NON_FIRMWARE'))::int AS done_count,
            COALESCE(MAX(COALESCE(ie.total_hours, 0)), 0)::numeric AS total_hours,
            MAX(c.updated_at) AS last_activity
     FROM work_orders wo
     LEFT JOIN work_order_items woi ON woi.work_order_id = wo.id
     LEFT JOIN classifications c ON c.work_order_item_id = woi.id
     LEFT JOIN item_estimations ie ON ie.work_order_item_id = woi.id
     ${where}
     GROUP BY wo.id
     ORDER BY (COUNT(*) FILTER (WHERE c.status = 'CODER_REVIEW') > 0) DESC,
              COUNT(*) FILTER (WHERE c.status = 'CODER_REVIEW') DESC,
              wo.updated_at DESC
     LIMIT ${limitPh} OFFSET ${offsetPh}`,
    params
  );
  return result.rows;
};


module.exports = {
  findKpis,
  findReviewQueue,
  findWorkQueue,
  findWoQueue,
  countWoQueue,
  findMachineModels,
  WOList,
};
