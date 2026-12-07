const pool = require('../config/db');

const findWorkload = async () => {
  const result = await pool.query(`
    WITH wo_hours AS (
      SELECT
        wo.id,
        wo.status,
        COALESCE(MAX(ie.total_hours), 0)::numeric AS work_order_hours
      FROM work_orders wo
      LEFT JOIN work_order_items woi ON woi.work_order_id = wo.id
      LEFT JOIN item_estimations ie ON ie.work_order_item_id = woi.id
      GROUP BY wo.id, wo.status
    )
    SELECT
      0::numeric AS queued_hours,
      COALESCE(SUM(work_order_hours) FILTER (
        WHERE status IN ('ANALYZED', 'FINALIZED', 'PRODUCTION', 'READY_TO_CLOSE')
      ), 0)::numeric AS in_progress_hours,
      COALESCE(SUM(work_order_hours) FILTER (
        WHERE status = 'COMPLETED'
      ), 0)::numeric AS completed_hours
    FROM wo_hours
  `);
  return result.rows[0];
};

module.exports = {findWorkload};