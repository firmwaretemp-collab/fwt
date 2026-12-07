export default function WorkloadOverview({ workload }) {
  const queued = Number(workload?.queued) || 0;
  const inProgress = Number(workload?.in_progress) || 0;
  const completed = Number(workload?.completed) || 0;
  const total = queued + inProgress + completed;
  const pct = (value) => (
    total > 0 ? Math.round((value / total) * 100) : 0
  );

  return (
    <div className="panel mb-16">
      <h3 className="mb-16">Workload Overview</h3>
      <div className="work-grid">
        <div className="work-card">
          <span className="work-bar" style={{ background: 'var(--text-faint)' }} />
          <div className="work-label">Queued Hours</div>
          <div className="work-value">{queued.toFixed(1)}h</div>
          <div className="work-sub">
            {queued > 0 ? `${pct(queued)}% pending backlog` : '0 pending backlog'}
          </div>
        </div>

        <div className="work-card">
          <span className="work-bar" style={{ background: 'var(--accent)' }} />
          <div className="work-label">In Progress Hours</div>
          <div className="work-value">{inProgress.toFixed(1)}h</div>
          <div className="work-sub" style={{ color: 'var(--accent)' }}>
            {pct(inProgress)}% active burden
          </div>
        </div>

        <div className="work-card">
          <span className="work-bar" style={{ background: 'var(--success)' }} />
          <div className="work-label">Completed Hours</div>
          <div className="work-value">{completed.toFixed(1)}h</div>
          <div className="work-sub" style={{ color: 'var(--success)' }}>
            {pct(completed)}% closed-out work
          </div>
        </div>

        <div className="work-card">
          <span className="work-bar" style={{ background: 'var(--accent)' }} />
          <div className="work-label">Total Hours</div>
          <div className="work-value">{total.toFixed(1)}h</div>
          <div className="work-sub">total estimated hours</div>
        </div>
      </div>
    </div>
  );
}