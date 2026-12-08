const emailService = require('../services/emailService');
const emailImportService = require('../services/emailImportService');

const start = (req, res) => res.redirect(emailService.getAuthUrl());

const authorizationUrl = (req, res, next) => {
  try {
    res.json({
      success: true,
      message: 'OAuth authorization URL generated',
      data: { url: emailService.getAuthUrl() },
    });
  } catch (err) { next(err); }
};

const callback = async (req, res, next) => {
  try {
    await emailService.handleCallback(req.query.code, req.query.state);
    res.send('<p>Gmail connected. You can close this tab.</p>');
  } catch (err) { next(err); }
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
    const data = await emailImportService.importFromGmail({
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
          ? 'A Gmail import is already running; try again shortly'
          : 'Gmail import is cooling down; try again later',
        data,
        errors: [],
      });
    }

    res.json({
      success: true,
      message: 'Gmail import completed',
      data,
    });
  } catch (err) {
    next(err);
  }
};

module.exports = { start, authorizationUrl, callback, list, get, importEmails };