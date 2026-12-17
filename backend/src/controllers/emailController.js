const emailService = require('../services/emailService');
const emailImportService = require('../services/emailImportService');

const start = async (req, res) => {
  res.status(410).json({
    success: false,
    message: 'User OAuth is disabled. Microsoft Graph uses application credentials.',
    data: null,
  });
};

const authorizationUrl = async (req, res) => {
  res.status(410).json({
    success: false,
    message: 'User OAuth is disabled. Microsoft Graph uses application credentials.',
    data: null,
  });
};

const callback = async (req, res) => {
  res.status(410).json({
    success: false,
    message: 'OAuth callback is disabled. Microsoft Graph uses application credentials.',
    data: null,
  });
};

const list = async (req, res, next) => {
  try {
    const data = await emailService.listEmails({ q: req.query.q, maxResults: req.query.max });
    res.json({ success: true, message: 'Emails retrieved', data });
  } catch (err) { next(err); }
};

const get = async (req, res, next) => {
  try {
    const data = await emailService.getEmail(req.params.id);
    res.json({ success: true, message: 'Email retrieved', data });
  } catch (err) { next(err); }
};

const importEmails = async (req, res, next) => {
  try {
    const data = await emailImportService.importFromGraph({
      max: req.body?.max || 20,
      user: req.user,
      ip_address: req.ip,
      source: 'manual',
    });

    if (data.limited) {
      if (data.retry_after_seconds) res.set('Retry-After', String(data.retry_after_seconds));
      return res.status(429).json({
        success: false,
        message: data.reason === 'already_running'
          ? 'A Microsoft Graph import is already running; try again shortly'
          : 'Microsoft Graph import is cooling down; try again later',
        data,
        errors: [],
      });
    }

    res.json({
      success: true,
      message: 'Microsoft Graph import completed',
      data,
    });
  } catch (err) { next(err); }
};

const status = async (req, res, next) => {
  try {
    res.json({
      success: true,
      message: 'Microsoft Graph status retrieved',
      data: await emailService.getStatus(),
    });
  } catch (err) { next(err); }
};

module.exports = { start, authorizationUrl, callback, list, get, importEmails, status };