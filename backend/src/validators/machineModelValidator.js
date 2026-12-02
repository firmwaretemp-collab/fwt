const { ApiError } = require('../middleware/errorHandler');

const MAX_CODE = 50;
const MAX_NAME = 200;

const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;

const fail = (next, errors) => {
  if (errors.length) return next(new ApiError(400, 'Validation failed', errors));
  next();
};

const validateModelCreate = (req, res, next) => {
  const { model_code, name } = req.body || {};
  const errors = [];

  if (!isNonEmptyString(model_code)) errors.push('model_code is required (non-empty string)');
  else if (model_code.trim().length > MAX_CODE) errors.push(`model_code must be at most ${MAX_CODE} characters`);

  if (!isNonEmptyString(name)) errors.push('name is required (non-empty string)');
  else if (name.trim().length > MAX_NAME) errors.push(`name must be at most ${MAX_NAME} characters`);

  fail(next, errors);
};

const validateModelUpdate = (req, res, next) => {
  const { model_code, name } = req.body || {};
  const errors = [];

  if (model_code !== undefined
      && (!isNonEmptyString(model_code) || model_code.trim().length > MAX_CODE)) {
    errors.push(`model_code must be a non-empty string of max ${MAX_CODE} characters`);
  }
  if (name !== undefined
      && (!isNonEmptyString(name) || name.trim().length > MAX_NAME)) {
    errors.push(`name must be a non-empty string of max ${MAX_NAME} characters`);
  }

  fail(next, errors);
};


module.exports = { validateModelCreate, validateModelUpdate};
