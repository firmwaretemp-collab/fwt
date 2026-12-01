import { useState } from 'react';
import { useValueToast } from '../components/Toast';
import { Link } from 'react-router-dom';
import useReviewQueue from './useReviewQueue';
import { reviewReasonLabel } from '../lib/reviewLabels';
import { useAuth } from '../context/AuthContext';

export default function ReviewQueue() {
  const { user, hasRole } = useAuth();
  const {
    items, error, loading, levels,
    selections, setLevelSelection,
    assistResponses, acceptAssist, ignoreAssist, assistPending, canConfirm,
    keywordInputs, setKeywordInputs,
    firmwareNames, setFirmwareNames,
    firmwareVersions, setFirmwareVersions,
    reviewing, review,
    page, setPage, totalPages,
  } = useReviewQueue();
  useValueToast(error);
  const [openNameFor, setOpenNameFor] = useState(null);
  const [openVersionFor, setOpenVersionFor] = useState(null);

  if (loading) return <div>Loading...</div>;
  if (error) return <div className="text-muted">Review queue unavailable.</div>;
  const firmwareVersionOptions = [...new Set(levels.flatMap((level) => level.firmware_versions || []))];

  return (
    <div>
      <h1>Custom Items Waiting For Review</h1>
      {items.length === 0 ? (
        <div className="panel text-muted">No items waiting for coder review.</div>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Work Order</th>
              <th>Model</th>
              <th>Title</th>
              <th>Reason</th>
              <th>Suggestion</th>
              <th>Complexity</th>
              <th>Action</th>
              <th>Firmware Name</th>
              <th>Firmware Version</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const decided = assistResponses[item.item_id] || item.assist_response;
              const suggestedLevel = levels.find(
                (level) => String(level.id) === String(item.assist_complexity_level_id)
              );
              const selectedLevel = levels.find(
                (level) => String(level.id) === String(selections[item.item_id])
              );
              const firmwareDisabled = !selectedLevel || selectedLevel.code === 'L0';
              const score = Math.round((Number(item.assist_match_score) || 0) * 100);
              const nameOptions = selectedLevel?.firmware_names || [];

              return (
              <tr key={item.item_id}>
                <td><Link to={`/work-orders/${item.work_order_id}`}>{item.wo_number}</Link></td>
                <td>
                  {[item.machine_model_code].filter(Boolean).join(' / ') || '-'}
                </td>
                <td>{item.title}</td>
                <td>
                  {item.classification_reason ? (
                    <div className="text-muted" style={{ fontSize: 12 }}>{item.classification_reason}</div>
                  ) : null}
                </td>
                <td>
                  {item.assist_kb_code ? (
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                          minWidth: 220,
                          maxWidth: 300
                        }}
                      >
                        {/* Suggested KB */}
                        <div style={{ fontSize: 12, fontWeight: 600 }}>
                          <span className="badge badge-muted">Suggestion</span>
                        {item.assist_fw_related != null && (
                            <span className="badge badge-info">
                              {item.assist_fw_related ? 'FW' : 'Non-FW'}
                            </span>
                          )}
                        </div>

                        {/* Suggested classification */}
                        <div className="flex gap-8 align-center" style={{ fontSize: 10 }}>
                          {suggestedLevel && (
                            <span className="badge badge-info">
                               {suggestedLevel.code}
                            </span>
                          )}
                          <span className='badge badge-muted'>{score}% match</span>
                        </div>

                        {/* Decision */}
                        <div style={{display:'flex', justifyContent: 'flex-end'}} className='gap-8'>
                          <button
                            className={`btn btn-sm ${decided === 'ACCEPTED' ? '' : 'btn-secondary'}`}
                            onClick={() => acceptAssist(item)}
                            disabled={reviewing === item.item_id}
                          >
                            ✔
                          </button>

                          <button
                            className={`btn btn-sm ${decided === 'IGNORED' ? 'btn-danger' : 'btn-secondary'}`}
                            onClick={() => ignoreAssist(item)}
                            disabled={reviewing === item.item_id}
                          >
                            X
                          </button>
                        </div>
                      </div>
                  ) : (
                    <span className="text-muted">No assistance</span>
                  )}
                </td>
                <td>
                  <select
                    value={selections[item.item_id] || ''}
                    onChange={(event) => setLevelSelection(item, event.target.value)}
                  >
                    <option value="">L0-L5</option>
                    {levels.map((level) => <option key={level.id} value={level.id}>{level.code} - {level.name}</option>)}
                  </select>
                </td>
                <td>
                  <button className="btn btn-sm" onClick={() => review(item)} disabled={!canConfirm(item) || reviewing === item.item_id}>
                    {reviewing === item.item_id ? 'Saving...' : '✔'}
                  </button>
                </td>
                <td>
                  <input
                    className="filter-input"
                    placeholder='firmware name'
                    maxLength={1000}
                    value={firmwareNames[item.item_id] ?? (item.firmware_names || []).join(', ')}
                    onChange={(event) => setFirmwareNames({ ...firmwareNames, [item.item_id]: event.target.value })}
                    onFocus={() => setOpenNameFor(item.item_id)}
                    onBlur={() => setOpenNameFor(null)}
                    disabled={firmwareDisabled}
                  />
                  {openNameFor === item.item_id && nameOptions.length > 0 && (
                    <div className="firmware-options">
                      {nameOptions.map((name) => (
                        <button
                          key={name}
                          type="button"
                          className="firmware-option"
                          onMouseDown={() => {
                            setFirmwareNames({ ...firmwareNames, [item.item_id]: name });
                            setOpenNameFor(null);
                          }}
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                  )}
                </td>
                <td>
                  <input
                    className="filter-input"
                    placeholder='firmware version'
                    maxLength={100}
                    value={firmwareVersions[item.item_id] ?? ''}
                    onChange={(event) => setFirmwareVersions({ ...firmwareVersions, [item.item_id]: event.target.value })}
                    onFocus={() => setOpenVersionFor(item.item_id)}
                    onBlur={() => setOpenVersionFor(null)}
                    disabled={firmwareDisabled}
                  />
                  {openVersionFor === item.item_id && firmwareVersionOptions.length > 0 && (
                    <div className="firmware-options">
                      {firmwareVersionOptions.map((version) => (
                        <button
                          key={version}
                          type="button"
                          className="firmware-option"
                          onMouseDown={() => {
                            setFirmwareVersions({ ...firmwareVersions, [item.item_id]: version });
                            setOpenVersionFor(null);
                          }}
                        >
                          {version}
                        </button>
                      ))}
                    </div>
                  )}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {totalPages > 1 && (
        <div className="flex justify-between align-center" style={{ marginTop: 12, flexWrap: 'wrap', gap: 8 }}>
          <span className="text-muted" style={{ fontSize: 13 }}>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-8">
            <button className="btn btn-secondary btn-sm" onClick={() => setPage(page - 1)} disabled={page <= 1}>Prev</button>
            <button className="btn btn-secondary btn-sm" onClick={() => setPage(page + 1)} disabled={page >= totalPages}>Next</button>
          </div>
        </div>
      )}
    </div>
  );
}
