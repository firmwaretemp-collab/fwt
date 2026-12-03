import { useValueToast } from '../components/Toast';
import ConfirmModal from '../components/ConfirmModal';
import useWorkOrderCreate from './useWorkOrderCreate';

export default function WorkOrderCreate() {
  const {
    form,
    fieldErrors,
    error,
    saving,
    duplicate,
    permissionError,
    handleChange,
    handleSubmit,
    handleCancel,
    handleOpenExisting,
    handleDismissDuplicate,
    handleConfirmOverwrite,
    handleDismissPermission,
  } = useWorkOrderCreate();
  useValueToast(error);

  return (
    <div className="glass-page">
      <h1>Create Work Order</h1>
      
      <div className='flex justify-center'>
        <div className="panel flex-1" style={{ maxWidth: 700 }}>
          <form onSubmit={handleSubmit}>
            <div className="form-row">
              <label htmlFor="wo_number">WO Number</label>
              <input id="wo_number" className="wo-number-input" name="wo_number" value={form.wo_number} onChange={handleChange} placeholder="2026002" aria-invalid={!!fieldErrors.wo_number} aria-describedby={fieldErrors.wo_number ? 'wo_number-error' : undefined} />
              {fieldErrors.wo_number && <small id="wo_number-error" className="field-error" role="alert">{fieldErrors.wo_number}</small>}
            </div>
            
            <div className="form-row">
              <label htmlFor="model" style={{ marginBottom: 4 }}>Model Code</label>
              <input id="model" className="wo-input-text sn-input" name="model" value={form.model.toUpperCase()} onChange={handleChange} placeholder="e.g. FWX-100" aria-invalid={!!fieldErrors.model} aria-describedby={fieldErrors.model ? 'model-error' : undefined} />
              {fieldErrors.model && <small id="model-error" className="field-error" role="alert">{fieldErrors.model}</small>}
            </div>
            <div className="form-row">
              <label htmlFor="serial_numbers" style={{ marginBottom: 4 }}>Serial Number(s)</label>
              <input
                id="serial_numbers"
                className="wo-input-text sn-input"
                name="serial_numbers"
                value={(form.serial_numbers || '').toUpperCase()}
                onChange={handleChange}
                placeholder="e.g. SN001, SN002, SN003"
                aria-invalid={!!fieldErrors.serial_numbers}
                aria-describedby={fieldErrors.serial_numbers ? 'serial_numbers-error' : undefined}
              />
              {fieldErrors.serial_numbers && <small id="serial_numbers-error" className="field-error" role="alert">{fieldErrors.serial_numbers}</small>}
              <small className="form-help" style={{color: '#6b7280', opacity: 0.7, fontWeight: 500}}>
                Enter multiple serial numbers separated by commas.
              </small>
            </div>

            <div className="form-row">
              <label htmlFor="itemsText">Customization Items</label>
              <textarea
                id="itemsText"
                className="wo-input-text"
                name="itemsText"
                value={form.itemsText}
                onChange={handleChange}
                placeholder={"1. Item one\n2. Item two\n3. Item three"}
                rows={4}
                aria-invalid={!!fieldErrors.itemsText}
                aria-describedby={fieldErrors.itemsText ? 'itemsText-error' : undefined}
              />
              {fieldErrors.itemsText && <small id="itemsText-error" className="field-error" role="alert">{fieldErrors.itemsText}</small>}
              <small className="form-help" style={{color: '#6b7280', opacity: 0.7, fontWeight: 500}}>
                Enter one item per line. Use numbering (1., 2.) or plain text.
              </small>
            </div>
            <div className='form-grid' style={{marginBottom:12}}>
              <div>
                <label htmlFor="customer">Customer</label>
                <input id="customer" className="wo-input-text" name="customer" value={form.customer} onChange={handleChange} aria-invalid={!!fieldErrors.customer} aria-describedby={fieldErrors.customer ? 'customer-error' : undefined} />
                {fieldErrors.customer && <small id="customer-error" className="field-error" role="alert">{fieldErrors.customer}</small>}
              </div>

              <div>
                <label>Revision</label>
                <input
                  className="wo-input-text"
                  type="number"
                  min="0"
                  name="revision"
                  value={form.revision}
                  onChange={handleChange}
                />
              </div>
            </div>
            <div className="flex gap-8">
              <button className="btn" type="submit" disabled={saving}>
                {saving ? 'Creating...' : 'Create'}
              </button>
              <button className="btn btn-secondary" type="button" onClick={handleCancel}>
                Cancel
              </button>
            </div>
          </form>
        </div>
      </div>

      {duplicate && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div className="panel" style={{ maxWidth: 440, width: '100%' }}>
            <h2 style={{ marginTop: 0 }}>Work order already exists</h2>
            <p>
              <strong>{form.wo_number.trim().toUpperCase()}</strong> already exists at revision{' '}
              <strong>{duplicate.existing_revision}</strong> (status {duplicate.existing_status}).
            </p>
            <p> Overwriting will re-analyze the work order.</p>
            <div className="flex gap-8 mt-8">
              <button className=" btn btn-danger" type="button" onClick={handleConfirmOverwrite} disabled={saving}>
                {saving ? 'Overwriting...' : 'Overwrite and reset'}
              </button>
              <button className="btn btn-secondary" type="button" onClick={handleOpenExisting}>Open existing</button>
              <button className="btn btn-secondary" type="button" onClick={handleDismissDuplicate}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={!!permissionError}
        title="Can’t edit this work order"
        message={permissionError}
        confirmLabel="OK"
        hideCancel
        onConfirm={handleDismissPermission}
        onClose={handleDismissPermission}
      />
    </div>
  );
}