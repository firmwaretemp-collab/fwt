const subject = ({ wo_number, customer }) => `Work Order ${wo_number} - ${customer || 'NA'} Estimation.`;

const firmwareItems = (items = []) => items.filter(
  (item) => item.fw_related && item.complexity_level_id && item.complexity_code !== 'L0'
);

const firmwareName = ({ firmware_name }) => firmware_name || 'N/A';

const line = (item, index) =>
  `${index + 1}. ${item.title} → ${item.complexity_code || ''}`;

const escapeHtml = (value = '') =>
  String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);

const body = ({ wo_number, customer, estimated_completion_date, firmware_name, firmware_version, items = [] }) => {
  const firmware = firmwareItems(items);
  const details = firmware.length === 0
    ? 'No firmware items were identified.'
    : `Firmware items:\n${firmware.map(line).join('\n')}`;
  return `Hello,\n\nYour request - Work Order ${wo_number} for ${customer || 'n/a'}- has been classified and is ready to proceed.\n\n${details}\n\nEstimated completion: ${estimated_completion_date || ''}\n\nFirmware name: ${firmwareName({ firmware_name })}\n\nFirmware version: ${firmware_version || 'N/A'}\n\nRegards,\nFirmware Team\n`;
};

const htmlBody = ({ wo_number, customer, estimated_completion_date, firmware_name, firmware_version, items = [] }) => {
  const firmware = firmwareItems(items);
  const details = firmware.length === 0
    ? '<p>No firmware items were identified.</p>'
    : `<p>Firmware items:</p><ol>${firmware.map((item) => (
      `<li>${escapeHtml(item.title)} → ${escapeHtml(item.complexity_code || '')}</li>`
    )).join('')}</ol>`;

  return `<!doctype html>
<html><body style="font-family:Arial,sans-serif;color:#1f2937;line-height:1.5">
  <p>Hello,</p>
  <p>Your request Work Order <strong>${escapeHtml(wo_number)} for ${escapeHtml(customer || 'n/a')}</strong> - has been classified and is ready to proceed.</p>
  ${details}
    <p>Estimated completion: <strong>${escapeHtml(estimated_completion_date)}</strong></p>
    <p>Firmware name: <strong>${escapeHtml(firmwareName({ firmware_name }))}</strong></p>
    <p>Firmware version: <strong>${escapeHtml(firmware_version || 'N/A')}</strong></p>
  <p>Regards,<br>Firmware Team</p>
</body></html>`;
};

module.exports = { subject, body, htmlBody };
