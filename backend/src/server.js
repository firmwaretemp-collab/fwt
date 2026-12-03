require('dotenv').config();
const app = require('./app');
const semanticStore = require('./services/semanticStore');
const workOrderRepository = require('./repositories/workOrderRepository');

const PORT = process.env.PORT || 5000;
const start = async () => {
  await workOrderRepository.ensureEmailUpdateQueueTable();
  require('./cronjob/workOrderEmailUpdateWorker');
  require('./cronjob/emailImportWorker');

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Firmware Custom backend running on port ${PORT}`);
    if (process.env.SEMANTIC_ENABLED !== '0') {
      semanticStore.getMatrix().catch(() => {});
    }
  });
};

start().catch((err) => {
  console.error('Backend startup failed:', err.message);
  process.exit(1);
});

// app.listen(PORT, '0.0.0.0', () => {
//   console.log(`Firmware Custom backend running on port ${PORT}`);
// //app.listen(PORT, () => {
//   //console.log(`Firmware Custom backend running on http://localhost:${PORT}`);
//   if (process.env.SEMANTIC_ENABLED !== '0') {
//     semanticStore.getMatrix().catch(() => {});
//   }
// });


