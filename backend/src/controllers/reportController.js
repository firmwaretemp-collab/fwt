const reportService = require('../services/reportService');

const getHistoricalReport = async (req, res, next) => {
  try {
    const data = await reportService.getHistoricalReport(req.query);
    res.json({ success: true, message: 'Historical quarter report retrieved', data });
  } catch (err) {
    next(err);
  }
};

module.exports = { getHistoricalReport };