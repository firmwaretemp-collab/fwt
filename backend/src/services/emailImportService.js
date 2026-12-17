const path = require('path');
const crypto = require('crypto');
const emailService = require('./emailService');
const uploadService = require('./workOrderUploadService');
const workOrderService = require('./workOrderService');
const userRepository = require('../repositories/userRepository');
const workOrderRepository = require('../repositories/workOrderRepository');

// Microsoft Graph import query; actual Graph filtering is implemented in emailService.listEmails.
const DEFAULT_QUERY = '';
const WO_FILENAME = /^WO(\d+).*\.((pdf)|(docx))$/i;
const SUBJECT_WO = /\bWO(\d+)\b/i;

const extractEmailAddress = (header = '') => {
  const match = String(header).match(/<([^>]+)>/);
  const email = (match ? match[1] : header).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
};
//in memory before parse. binary
const sha256 = (buffer) =>
  crypto.createHash('sha256').update(buffer).digest('hex');

const parseAttachment = async (message, attachment) => {
  const mailbox = attachment.mailbox || message.mailbox;
  const buffer = await emailService.getAttachment(
    message.id,
    attachment.attachmentId,
    mailbox
  );
  const ext = path.extname(attachment.filename).toLowerCase();

  const fields = ext === '.docx'
    ? await uploadService.parseWorkOrderDocx(buffer)
    : await uploadService.parseWorkOrderPdf(buffer);

  return { fields, hash:sha256(buffer) };
};

//deleted later
const rejectionReason = (attachment, fields, filenameMatch) => {
  const missing = [
    !fields.wo_number && 'wo_number',
    !(Number.isInteger(fields.revision) && fields.revision >= 0) && 'revision',
    !fields.customer && 'customer',
    !fields.model_code && 'model_code',
    !(fields.customize_with || []).every((item) => item.title && item.title.trim()) && 'items.title',
  ].filter(Boolean);

  if (missing.length) return `Field wajib tidak ditemukan: ${missing.join(', ')}`;

  if (String(fields.wo_number).replace(/\D/g, '') !== filenameMatch[1]) {
    return 'Nomor WO pada nama file berbeda dari nomor di dokumen';
  }
  return null;
};

const getTodayStartWibIso = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));

  // Jakarta is UTC+07:00: 00:00 Jakarta = previous UTC date 17:00 UTC.
  return new Date(Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
    -7,
    0,
    0
  )).toISOString();
};

const runImportFromGraph = async ({
  q = DEFAULT_QUERY, max = 10, user, ip_address,
} = {}) => {
  const todayStart = getTodayStartWibIso();
  const todayStartTime = new Date(todayStart).getTime();
  const processedLabel = 'WO_IMPORTED';
  await emailService.ensureLabel(processedLabel);
  const messages = await emailService.listEmails({
    q,
    maxResults: max,
    todayStart,
  });
  const result = { imported: [], skipped: [], failed: [] };
  const retryMessageIds = new Set();
  

  for (const message of messages) {
    const messageId = message.id;

    const receivedTime = new Date(message.date).getTime();
    if (!Number.isFinite(receivedTime) || receivedTime < todayStartTime) {
      continue;
    }

    let sender;
    try {
      const subjectMatch = String(message.subject || '').match(SUBJECT_WO);
      if(!subjectMatch) {
        result.skipped.push({
          mailbox: message.mailbox,
          message_id: messageId,
          reason: 'subject tidak memenuhi format Work Order dengan benar',
        });
        continue;
      }
      
      const senderEmail = extractEmailAddress(message.from);
      if (!senderEmail) throw new Error('Alamat pengirim tidak valid');

      sender = await userRepository.findUserActiveWithEmailId(senderEmail);
      if (!sender) {
        // retryMessageIds.add(messageId);
        result.skipped.push({ message_id: messageId, from: senderEmail, reason: 'User is not registered/inactive' });
        continue;
      }
      if (!sender.roles.includes('PM')) {
        retryMessageIds.add(messageId);
        result.skipped.push({ message_id: messageId, from: senderEmail, reason: 'User is not on the customer list' });
        continue;
      }
    } catch (err) {
      result.failed.push({ message_id: messageId, reason: err.message });
      continue;
    }

    const candidates = (message.attachments || [])
      .filter((attachment) => WO_FILENAME.test(attachment.filename || ''))
      .sort((a, b) => a.filename.localeCompare(b.filename));

    if (!candidates.length) {
      result.skipped.push({
        message_id: messageId,
        from: extractEmailAddress(message.from),
        reason: 'Tidak ada lampiran PDF/DOCX dengan nama WO + nomor',
      });
      continue;
    }

    // 1) Parse all kandidat dulu, dikelompokkan per nomor WO.
    const byWoNumber = new Map();
    for (const attachment of candidates) {
      try {
        const parsed = await parseAttachment(message, attachment);
        const reason = rejectionReason(
          attachment, parsed.fields, attachment.filename.match(WO_FILENAME)
        );

        if (reason) {
          result.skipped.push({ message_id: messageId, filename: attachment.filename, reason });
          continue;
        }

        const woNumber = String(parsed.fields.wo_number).replace(/\D/g, '');
        if (!byWoNumber.has(woNumber)) byWoNumber.set(woNumber, []);
        byWoNumber.get(woNumber).push({ attachment, parsed });
      } catch (err) {
        result.failed.push({ message_id: messageId, filename: attachment.filename, reason: err.message });
      }
    }

    // 2) Proses tiap nomor WO sendiri-sendiri.
    const woNumbers = [...byWoNumber.keys()].sort((a, b) => Number(a) - Number(b));

    for (const woNumber of woNumbers) {
      const files = byWoNumber.get(woNumber);
      const highest = Math.max(...files.map((f) => f.parsed.fields.revision));
      const winners = files.filter((f) => f.parsed.fields.revision === highest);

     const distinctHashes = new Set(winners.map((f) => f.parsed.hash));

      if (distinctHashes.size > 1) {
        // Revisi tertinggi sama, tetapi isi dokumen berbeda.
        winners.forEach((f) => result.skipped.push({
          message_id: messageId,
          filename: f.attachment.filename,
          wo_number: woNumber,
          revision: highest,
          ambiguous: true,
          reason: `another file has higher version${highest}`,
        }));
        continue;
      }
      const winner = winners[0];
      //lampiran totally same
      for (const duplicate of winners.slice(1)) {
        result.skipped.push({
          message_id: messageId,
          filename: duplicate.attachment.filename,
          wo_number: woNumber,
          revision: highest,
          reason: 'duplicate file detected',
        });
      }

      const { attachment, parsed } = winners[0];
      const payload = uploadService.toCreatePayload(parsed.fields);

      try {
        let wo;
        let action;

        try {
          wo = await workOrderService.createWorkOrder({
            ...payload,
            overwrite: false,
            created_by: sender.id,
            roles: sender.roles,
            ip_address,
          });
          action = 'created';
        } catch (err) {
          const duplicate = err.statusCode === 409 && err.data?.code === 'WO_DUPLICATE';

          if (!duplicate) throw err;

          const oldRevision = Number(err.data.existing_revision);
          if (!Number.isInteger(payload.revision) || payload.revision <= oldRevision) {
            result.skipped.push({
              message_id: messageId,
              filename: attachment.filename,
              wo_number: payload.wo_number,
              revision: payload.revision,
              reason: `Work order existed on version ${oldRevision}; higher version will be recorded`,
            });
            continue; // lanjut ke WO berikutnya
          }

          wo = await workOrderService.createWorkOrder({
            ...payload,
            overwrite: true,
            created_by: sender.id,
            roles: sender.roles,
            ip_address,
          });
          action = 'revised';
        }

        result.imported.push({
          message_id: messageId,
          filename: attachment.filename,
          file_sha256: parsed.hash,
          action,
          work_order_id: wo.id,
          wo_number: wo.wo_number,
          revision: wo.revision,
          status: 'ANALYZED',
          analysis: wo.analysis || null,
        });
      } catch (err) {
        result.failed.push({
          message_id: messageId,
          filename: attachment.filename,
          wo_number: payload.wo_number,
          revision: payload.revision,
          reason: err.message,
        });
      }
    }
  }

  const retryIds = new Set([
    ...retryMessageIds,
    ...result.failed.map((item) => item.message_id),
  ]);
  const completedMessageIds = messages
    .filter((message) => !retryIds.has(message.id))
    .map((message) => ({ id: message.id, mailbox: emailService.getCenterMailbox() }));

  try {
    await emailService.addLabelToMessages(completedMessageIds, processedLabel);
  } catch (error) {
    for (const messageId of completedMessageIds) {
      result.failed.push({
        mailbox: emailService.getCenterMailbox(),
        message_id: messageId.id,
        reason: `Failed to apply Microsoft Graph category ${processedLabel}: ${error.message}`,
      });
    }
  }

  // Central mailbox category marking prevents successful/skipped messages from
  // being scanned repeatedly after the current day gate.

  return {
    scanned: messages.length,
    imported_count: result.imported.length,
    skipped_count: result.skipped.length,
    failed_count: result.failed.length,
    ...result,
  };
};

const importFromGraph = async (options = {}) => {
  const source = options.source || 'manual';
  const lease = await workOrderRepository.acquireGmailImportLease();
  if (!lease.acquired) {
    console.warn('[MICROSOFT GRAPH IMPORT] run not started', {
      source,
      pid: process.pid,
      reason: lease.reason,
      retryAfterSeconds: lease.retryAfterSeconds || null,
      lastStartedAt: lease.lastStartedAt || null,
    });
    return {
      limited: true,
      reason: lease.reason,
      retry_after_seconds: lease.retryAfterSeconds || null,
      last_started_at: lease.lastStartedAt || null,
    };
  }

  const max = Math.min(Math.max(Number(options.max) || 20, 1), 20);
  console.log('[MICROSOFT GRAPH IMPORT] run started', {
    source,
    pid: process.pid,
    startedAt: lease.startedAt,
    cooldownMinutes: lease.cooldownMinutes,
    maxMessages: max,
  });
  try {
    return await runImportFromGraph({ ...options, max });
  } finally {
    await workOrderRepository.releaseGmailImportLease(lease.client);
    console.log('[MICROSOFT GRAPH IMPORT] global lease released', {
      source,
      pid: process.pid,
      startedAt: lease.startedAt,
    });
  }
};

// Compatibility export for existing controller/cron imports.
module.exports = { importFromGmail: importFromGraph, importFromGraph };
