const reportRepository = require('../repositories/reportRepository');
const workOrderRepository = require('../repositories/workOrderRepository');
const { assertOptionalDate } = require('../utils/validation');
const { ApiError } = require('../middleware/errorHandler');

const MAX_REPORT_SPAN_DAYS = 5 * 366;

const WORK_ORDER_LIST_LIMIT = 50;

const pad2 = (n) => String(n).padStart(2, '0');

const quarterLabel = (ymd) => {
  const m = Number(ymd.slice(5, 7));
  return `${ymd.slice(0, 4)}-Q${Math.floor((m - 1) / 3) + 1}`;
};

const quarterEnd = (ymd) => {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(5, 7));
  const lastDay = new Date(Date.UTC(y, m + 2, 0)).getUTCDate();
  return `${y}-${String(m + 2).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
};

const getHistoricalReport = async (query = {}) => {
  const year = (query.year || '').trim();
  const quarter = (query.quarter || '').trim();
  if (!/^\d{4}$/.test(year)) {
    throw new ApiError(400, 'Validation failed', ['"year" must be a 4-digit year']);
  }
  let quarterNo = null;
  if (quarter !== '') {
    quarterNo = Number(quarter);
    if (!/^[1-4]$/.test(quarter)) {
      throw new ApiError(400, 'Validation failed', ['"quarter" must be 1 to 4']);
    }
  }

  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const rows = await reportRepository.findQuarterlyReport(from, to);
  const quarters = rows.map((r, i) => ({
    year,
    quarter: `Q${i + 1}`,
    work_orders: r.work_orders,
    custom_items: r.custom_items,
    estimated_hours: Number(r.hours_total),
    completed_hours: Number(r.hours_completed),
    coder_reviews: r.coder_reviews,
  }));

  // One extra query, only for a drill-down into a single quarter. total is the
  // window count, so it stays exact even when the 50-row cap bites.
  let workOrders = null;
  if (quarterNo) {
    const from = `${year}-${pad2((quarterNo - 1) * 3 + 1)}-01`;
    const list = await workOrderRepository.findAll({
      page: 1,
      limit: WORK_ORDER_LIST_LIMIT,
      from,
      to: quarterEnd(from),
    });
    workOrders = {
      total: list.total,
      items: list.items.map(({ total, ...rest }) => rest),
    };
  }

  return {
    year,
    quarter: quarterNo,
    selected_quarter: quarterNo ? quarters[quarterNo - 1] : null,
    quarters,
    work_orders: workOrders,
  };
};

module.exports = { getHistoricalReport };