const express = require('express');
const multer = require('multer');
const path = require('path');
const workOrderController = require('../controllers/workOrderController');
const itemController = require('../controllers/itemController');
const commentController = require('../controllers/commentController');
const productionController = require('../controllers/productionController');
const woAccessController = require('../controllers/woAccessController');
const uploadController = require('../controllers/uploadController');
const grantStatusController = require('../controllers/grantStatusController');

const { authenticate, authorize } = require('../middleware/auth');
const { ApiError } = require('../middleware/errorHandler');
const { requireIntegerParams } = require('../middleware/validateParams');
const {
  validateWorkOrderCreate,
  validateGroupCreate,
  validateGroupUpdate,
  validateItemCreate,
  validateItemUpdate,
  validateReview,
  validateReviewCorrection,
  validateProductionTaskUpdate,
  validateAccessGrant,
  validateWorkOrderNotes,
  validateWorkOrderFirmware,
} = require('../validators/workOrderValidator');

const router = express.Router();

const ALLOWED_EXTENSIONS = ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.txt', '.png', '.jpg', '.jpeg', '.zip', '.7z'];

const storage = multer.diskStorage({
  destination: path.join(__dirname, '..', '..', 'uploads'),
  filename: (req, file, cb) => {
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `${unique}${path.extname(file.originalname)}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_EXTENSIONS.includes(ext)) return cb(null, true);
    cb(new Error(`File type "${ext}" not allowed. Allowed: ${ALLOWED_EXTENSIONS.join(', ')}`));
  },
});

const uploadPdf = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === '.pdf' || ext === '.docx') return cb(null, true);
    cb(new ApiError(400, 'Only PDF or DOCX files are allowed'));
  },
});

router.use(authenticate);

router.put('/items/:itemId', authorize('PM'), requireIntegerParams('itemId'), validateItemUpdate, itemController.updateItem);
router.delete('/items/:itemId', authorize('PM'), requireIntegerParams('itemId'), itemController.deleteItem);
router.post('/items/:itemId/review', authorize('CODER'), requireIntegerParams('itemId'), validateReview, itemController.reviewItem);
router.put('/items/:itemId/review-correction', authorize('CODER'), requireIntegerParams('itemId'), validateReviewCorrection, itemController.correctReviewedItem);

router.get('/', authorize('PM', 'CODER'), workOrderController.list);
router.get('/review-queue', authorize('CODER'), workOrderController.reviewQueue);
router.get('/pending-review', authorize('PM', 'CODER'), workOrderController.pendingReview);
router.post('/', authorize('PM', 'ADMIN'), validateWorkOrderCreate, workOrderController.create);
router.post('/upload', authorize('PM'), uploadPdf.single('file'), uploadController.previewWorkOrder);
router.post('/upload/confirm', authorize('PM'), uploadController.confirmUploadWorkOrder);
router.get('/:id', authorize('PM', 'CODER'), requireIntegerParams('id'), workOrderController.getById);
router.delete('/:id', authorize('ADMIN'), requireIntegerParams('id'), workOrderController.deleteWorkOrder);
router.put('/:id/assign', authorize('ADMIN'), requireIntegerParams('id'), grantStatusController.assignCoder);

router.post('/:id/groups', authorize('PM'), requireIntegerParams('id'), validateGroupCreate, workOrderController.addGroup);
router.put('/:id/groups/:groupId', authorize('PM'), requireIntegerParams('id', 'groupId'), validateGroupUpdate, workOrderController.updateGroup);
router.delete('/:id/groups/:groupId', authorize('PM'), requireIntegerParams('id', 'groupId'), workOrderController.deleteGroup);

router.post('/:id/items', authorize('PM'), requireIntegerParams('id'), validateItemCreate, itemController.addItem);

router.post('/:id/analyze', authorize('PM'), requireIntegerParams('id'), workOrderController.analyze);
router.post('/:id/finalize', authorize('PM', 'ADMIN'), requireIntegerParams('id'), workOrderController.finalize);
router.get('/:id/access', authorize('PM', 'CODER'), requireIntegerParams('id'), woAccessController.listAccess);
router.post('/:id/access', authorize('PM'), requireIntegerParams('id'), validateAccessGrant, woAccessController.grantAccess);
router.delete('/:id/access/:userId', authorize('PM'), requireIntegerParams('id', 'userId'), woAccessController.revokeAccess);
router.post('/:id/production', authorize('CODER'), requireIntegerParams('id'), productionController.startProduction);
router.put('/:id/production/tasks/:taskId', authorize('CODER'), requireIntegerParams('id', 'taskId'), validateProductionTaskUpdate, productionController.completeProductionTask);
router.post('/:id/production/complete', authorize('CODER'), requireIntegerParams('id'), productionController.completeProduction);

router.post('/:id/close', authorize('ADMIN'), requireIntegerParams('id'), productionController.closeWO);
router.post('/:id/reopen', authorize('ADMIN'), requireIntegerParams('id'), productionController.reopenWO);

router.put('/:id/admin-status', authorize('ADMIN'), requireIntegerParams('id'), grantStatusController.adminChangeStatus);
router.put('/:id/notes', authorize('CODER'), requireIntegerParams('id'), validateWorkOrderNotes, workOrderController.updateNotes);
router.put('/:id/firmware', authorize('CODER'), requireIntegerParams('id'), validateWorkOrderFirmware, workOrderController.updateFirmware);

router.get('/:id/comments', authorize('PM', 'CODER'), requireIntegerParams('id'), commentController.listComments);
router.post('/:id/comments', authorize('PM', 'CODER'), requireIntegerParams('id'), commentController.createComment);
router.delete('/:id/comments/:commentId', authorize('PM', 'CODER', 'ADMIN'), requireIntegerParams('id', 'commentId'), commentController.deleteComment);


module.exports = router;