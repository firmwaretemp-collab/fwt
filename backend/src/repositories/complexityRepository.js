const pool = require('../config/db');

const findAll = async () => {
  const result = await pool.query(
    `SELECT cl.id, cl.code, cl.name, cl.description,
            cl.requirement_review_h, cl.code_development_h, cl.peer_review_fixing_h,
            cl.bench_testing_h, cl.unit_testing_h, cl.total_hours, cl.is_active,
            COALESCE((
              SELECT array_agg(name ORDER BY lower(name))
              FROM (SELECT DISTINCT name FROM complexity_level_firmware_names WHERE is_active) f
            ), '{}') AS firmware_names,
            coalesce((
            select array_agg(version_code order by lower(version_code))
            from (select distinct version_code from complexity_level_firmware_names
            where is_active and version_code <> '')
            fv), '{}') as firmware_versions
     FROM complexity_levels cl
     ORDER BY cl.id`
  );
  return result.rows;
};

const findById = async (id) => {
  const result = await pool.query(
    `SELECT id, code, name, description,
            requirement_review_h, code_development_h, peer_review_fixing_h,
            bench_testing_h, unit_testing_h, total_hours, is_active
     FROM complexity_levels
     WHERE id = $1`,
    [id]
  );
  return result.rows[0] || null;
};

const findByCode = async (code) => {
  const result = await pool.query(
    `SELECT id FROM complexity_levels WHERE code = $1`,
    [code]
  );
  return result.rows[0] || null;
};

const create = async ({ code, name, description, requirement_review_h, code_development_h, peer_review_fixing_h, bench_testing_h, unit_testing_h }) => {
  const result = await pool.query(
    `INSERT INTO complexity_levels
       (code, name, description, requirement_review_h, code_development_h,
        peer_review_fixing_h, bench_testing_h, unit_testing_h)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, code, name, description,
               requirement_review_h, code_development_h, peer_review_fixing_h,
               bench_testing_h, unit_testing_h, total_hours, is_active`,
    [code, name, description || null, requirement_review_h, code_development_h, peer_review_fixing_h, bench_testing_h, unit_testing_h]
  );
  return result.rows[0];
};

const update = async (id, { code, name, description, requirement_review_h, code_development_h, peer_review_fixing_h, bench_testing_h, unit_testing_h, is_active }) => {
  const result = await pool.query(
    `UPDATE complexity_levels
     SET code = COALESCE($2, code),
         name = COALESCE($3, name),
         description = COALESCE($4, description),
         requirement_review_h = COALESCE($5, requirement_review_h),
         code_development_h = COALESCE($6, code_development_h),
         peer_review_fixing_h = COALESCE($7, peer_review_fixing_h),
         bench_testing_h = COALESCE($8, bench_testing_h),
         unit_testing_h = COALESCE($9, unit_testing_h),
         is_active = COALESCE($10, is_active),
         updated_at = NOW()
     WHERE id = $1
     RETURNING id, code, name, description,
               requirement_review_h, code_development_h, peer_review_fixing_h,
               bench_testing_h, unit_testing_h, total_hours, is_active`,
    [id, code, name, description, requirement_review_h, code_development_h, peer_review_fixing_h, bench_testing_h, unit_testing_h, is_active]
  );
  return result.rows[0] || null;
};

const remove = async (id) => {
  const result = await pool.query(
    `UPDATE complexity_levels SET is_active = FALSE, updated_at = NOW() WHERE id = $1 RETURNING id`,
    [id]
  );
  return result.rows[0] || null;
};

const upsertFirmwareVersion = async ({ complexityLevelId = null, name, versionCode }) => {
  const result = await pool.query(
    `INSERT INTO complexity_level_firmware_names (complexity_level_id, name, version_code)
     VALUES ($1, $2, $3)
     ON CONFLICT (lower(name), lower(version_code))
     DO UPDATE SET name = EXCLUDED.name
     RETURNING id, name, version_code`,
    [complexityLevelId, name, versionCode]
  );
  return result.rows[0];
};

module.exports = { findAll, findById, findByCode, create, update, remove, upsertFirmwareVersion };