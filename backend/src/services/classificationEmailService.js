const workOrderRepository = require('../repositories/workOrderRepository');
const template = require('../templates/classificationReady');
const emailService = require('./emailService');

const sendClassificationComplete = async (workOrderId, queueContext = {}, { beforeSend } = {}) => {
  let workOrderNumber;
  console.log('[CLASSIFICATION EMAIL] attempt started', { ...queueContext, workOrderId });
  console.log('[classification email] config', {
    ...queueContext,
    hasTenantId: Boolean(process.env.MS_TENANT_ID),
    hasClientId: Boolean(process.env.MS_CLIENT_ID),
    hasClientSecret: Boolean(process.env.MS_CLIENT_SECRET),
    hasMailbox: Boolean(process.env.MS_MAILBOX),
    hasGraphConnection: Boolean(emailService.hasRefreshToken?.()),
    hasSendScope: String(process.env.MS_GRAPH_SCOPES || '')
      .split(/\s+/)
      .includes('Mail.Send'),
    hasApplicationScope: String(process.env.MS_GRAPH_SCOPES || 'https://graph.microsoft.com/.default')
      .includes('graph.microsoft.com/.default'),
  });

  if (typeof emailService.sendMail !== 'function') {
    console.warn('[CLASSIFICATION EMAIL] skipped: send function unavailable', { ...queueContext, workOrderId });
    return false;
  }

  if (!emailService.isConnected?.()) {
    console.warn('[CLASSIFICATION EMAIL] skipped: OAuth client not configured', { ...queueContext, workOrderId });
    return false;
  }

  try {
    const { workOrder, items } =
      await workOrderRepository.findClassificationEmailDataByWorkOrderId(workOrderId);

    if (!workOrder) {
      console.warn('[CLASSIFICATION EMAIL] skipped: work order not found', { ...queueContext, workOrderId });
      return false;
    }
    workOrderNumber = workOrder.wo_number;

    if (!workOrder.created_by_email) {
      console.warn('[CLASSIFICATION EMAIL] skipped: creator email missing', {
        ...queueContext,
        workOrderId,
        workOrderNumber: workOrder.wo_number,
        createdBy: workOrder.created_by,
      });
      return false;
    }

    const gate = await workOrderRepository.getClassificationEmailGate(workOrderId);
    if (!gate.allowed) {
      console.warn('[CLASSIFICATION EMAIL] skipped by send gate', {
        ...queueContext,
        workOrderId,
        workOrderNumber: workOrder.wo_number,
        reasons: gate.reasons,
        gate: gate.details,
        previousEmailSentAt: workOrder.completion_email_sent_at,
      });
      return false;
    }

    const templateData = {
      wo_number: workOrder.wo_number,
      customer: workOrder.customer,
      work_order_id: workOrder.id,
      estimated_completion_date: workOrder.estimated_completion_date,
      firmware_name: workOrder.firmware_name,
      firmware_version: workOrder.firmware_version,
      items,
      is_update: Boolean(workOrder.completion_email_sent_at),
    };

    if (beforeSend) await beforeSend();

    const sent = await emailService.sendMail({
      to: workOrder.created_by_email,
      subject: template.subject(workOrder, { isUpdate: Boolean(workOrder.completion_email_sent_at) }),
      text: template.body(templateData),
      html: template.htmlBody(templateData),
    });
    await workOrderRepository.markCompletionEmailSent(workOrderId);

    console.log('[CLASSIFICATION EMAIL] Microsoft Graph accepted message', {
      ...queueContext,
      workOrderId,
      workOrderNumber: workOrder.wo_number,
      emailType: workOrder.completion_email_sent_at ? 'update' : 'initial',
      estimatedCompletionDate: workOrder.estimated_completion_date,
      graphMessageId: sent?.id || null,
    });
    return true;
  } catch (err) {
    console.error('[CLASSIFICATION EMAIL] delivery failed', {
      ...queueContext,
      workOrderId,
      workOrderNumber,
      message: err.message,
      code: err.code,
      status: err.response?.status,
      errors: err.errors,
      graphError: err.response?.data?.error || undefined,
      graphErrorDescription: err.response?.data?.error_description || undefined,
    });
    throw err;
  }
};


module.exports = { sendClassificationComplete};