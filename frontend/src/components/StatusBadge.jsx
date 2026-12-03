// Maps classification status to a badge
const MAP = {
  CLASSIFIED: { label: 'Classified', cls: 'badge-success' },
  NON_FIRMWARE: { label: 'Non-Firmware', cls: 'badge-muted' },
  CODER_REVIEW: { label: 'Pending Review', cls: 'badge-warning' },
  PENDING: { label: 'Pending', cls: 'badge-info' },
  ANALYZED: { label: 'Open - Analyze', cls: 'badge-warning' },
  FINALIZED: { label: 'Open - Ready', cls: 'badge-warning' },
  PRODUCTION: { label: 'On-Going', cls: 'badge-success' },
  READY_TO_CLOSE: { label: 'Final', cls: 'badge-muted' },
  COMPLETED: { label: 'Close', cls: 'badge-info' },
};

export const statusBadgeMeta = (status) => MAP[status] || { label: status || 'Unknown', cls: 'badge-muted' };

export default function StatusBadge({ status, stale }) {
  const item = statusBadgeMeta(status);
  return (
    <span
      className={`badge ${item.cls}${stale ? ' badge-stale' : ''}`}
      title={stale ? 'Stale — item text changed after last analysis' : undefined}
    >
      {item.label}{stale ? ' · stale' : ''}
    </span>
  );
}
