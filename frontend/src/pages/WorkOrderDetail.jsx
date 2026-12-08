import { useState } from 'react';
import { useValueToast } from '../components/Toast';
import { useAuth } from '../context/AuthContext';
import useWorkOrderDetail from './useWorkOrderDetail';
import WOStatusAccess from '../components/work-order/WOStatusAccess';
import WOModelSerial from '../components/work-order/WOModelSerial';
import WOEstimationPreview from '../components/work-order/WOEstimationPreview';
import WOProductionNotes from '../components/work-order/WOProductionNotes';
import WOComments from '../components/work-order/WOComments';
import ConfirmModal from '../components/ConfirmModal';
import StatusBadge, {statusBadgeMeta} from '../components/StatusBadge';

export default function WorkOrderDetail() {
  const { hasRole, user } = useAuth();
  const [firmwareFormOpen, setFirmwareFormOpen] = useState(false);
  const isCoder = hasRole('CODER');
  const {
    wo, error, loading, analyzing, finalizing, startingProduction, completing, savingTaskId, message,
    correctionLevels, correctionForm, correctingItemId, correctionConfirmOpen, correctionConfirmMessage,
    beginCorrection, cancelCorrection, updateCorrectionForm, saveCorrection, confirmCorrection,
    handleItemChange, handleEditItem, handleUpdateItem, cancelEdit,
    firmwareForm, firmwareCatalog, setFirmwareForm, savingFirmware, handleSaveFirmware: saveFirmware,
    showAddItemForm, openAddItem, handleAddItem, handleDeleteItem, handleAnalyze, handleFinalize,
    finalizeConfirm, startConfirm, completeConfirm,
    openFinalizeConfirm, closeFinalizeConfirm, openStartConfirm, closeStartConfirm,
    openCompleteConfirm, closeCompleteConfirm,
    
    itemForm, editingItemId,
    handleStartProduction, handleCompleteProduction, handleCompleteTask,
    changingStatus, handleAdminStatusChange,
    groupForm, editingGroupId, showAddGroup, handleGroupFormChange, openAddGroup, openEditGroup,
    cancelGroupForm, handleSubmitGroup, handleDeleteGroup,
    deleteGroupConfirm, deletingGroup, openDeleteGroupConfirm, closeDeleteGroupConfirm,
    access, accessBusy, users, canEdit, canManageAccess, isAdmin,
    pendingStatus, setPendingStatus,
    coders, assigning, handleAssignCoder,
    notes, setNotes, savingNotes, editing, setEditing, handleSaveNotes,
    handleGrantAccess, handleRevokeAccess,
    pendingRevoke, setPendingRevoke,
    deleteItemConfirm, openDeleteItemConfirm, closeDeleteItemConfirm,
  } = useWorkOrderDetail();
  const handleSaveFirmware = async (event) => {
    const saved = await saveFirmware(event);
    if (saved) setFirmwareFormOpen(false);
  };

  useValueToast(error);
  useValueToast(message, 'success');

  if (loading) return <div>Loading...</div>;
  if (error && !wo) return <div className="text-muted">Work order unavailable.</div>;
  if (!wo) return <div className="text-muted">Work order not found</div>;

  const items = wo.items || [];
  const countOpenItem = items.filter((t) => t.classification_status === 'CODER_REVIEW' || t.fw_related === null).length;
  const allNonFirmware = items.length > 0 && items.every((item) => item.fw_related === false
    && ['CLASSIFIED', 'NON_FIRMWARE'].includes(item.classification_status));
  const reviewedItems = countOpenItem > 0
    ? `Waiting for (${countOpenItem} left)`
    : allNonFirmware ? 'Complete Work Order' : 'Request Work Order';
  
  const productionTasks = wo.production_tasks || [];
  const openTaskCount = productionTasks.filter((t) => !t.completed).length;
  const completeAllLabel = openTaskCount > 0
    ? `Finalize (${openTaskCount} item${openTaskCount === 1 ? '' : 's'} left)`
    : 'Finalize';

  const groups = wo.groups || [];
  const groupsEditable = wo.status === 'ANALYZED';
  const itemsEditable = groupsEditable;
  const staleVerdicts = items.some((i) => i.verdict_stale === true);
  const isOwner = Number(wo.created_by) === Number(user?.id);
  const isGranted = access.some((a) => Number(a.user_id) === Number((useAuth().user?.id)));
  const canComment = hasRole('ADMIN') || hasRole('CODER') || (hasRole('PM') && (isOwner || isGranted));
  const assignedCoderId = wo.assigned_coder_id;
  const isAssignedToMe = hasRole('CODER') && assignedCoderId != null && user && Number(assignedCoderId) === Number(user.id);
  const blockedByAssignment = hasRole('CODER') && !hasRole('ADMIN') && assignedCoderId != null && !isAssignedToMe;
  const canEditFirmware = (hasRole('ADMIN') || (isCoder && isAssignedToMe))
    && !['PRODUCTION', 'READY_TO_CLOSE', 'COMPLETED'].includes(wo.status);
  const hasFirmwareItems = items.some((item) => item.fw_related === true);
  const firmwareNames = [...new Set(firmwareCatalog.map((entry) => entry.name))];
  if (firmwareForm.firmware_name && !firmwareNames.some((name) => name.toLowerCase() === firmwareForm.firmware_name.toLowerCase())) {
    firmwareNames.push(firmwareForm.firmware_name);
  }
  const firmwareVersions = [...new Set(firmwareCatalog.map((entry) => entry.version_code))];
  if (firmwareForm.firmware_version && !firmwareVersions.some((version) => version.toLowerCase() === firmwareForm.firmware_version.toLowerCase())) {
    firmwareVersions.push(firmwareForm.firmware_version);
  }
  const canStartProduction = Boolean(
    isCoder && assignedCoderId != null && user && Number(assignedCoderId) === Number(user.id)
  );
  const missingRequestRequirements = [
    assignedCoderId == null && 'assign a coder',
    hasFirmwareItems && !wo.firmware_name?.trim() && 'set firmware name',
    hasFirmwareItems && !wo.firmware_version?.trim() && 'set firmware version',
  ].filter(Boolean);
  const requestWorkOrderDisabledReason = missingRequestRequirements.length
    ? `To request this work order, ${missingRequestRequirements.join(' and ')}.`
    : undefined;

  return (
    <div className="glass-page">
      <WOStatusAccess 
        wo={wo}
        canManageAccess={canManageAccess}
        isCoder={isCoder}
        finalizing={finalizing}
        startingProduction={startingProduction}
        completing={completing}
        changingStatus={changingStatus}
        openFinalizeConfirm={openFinalizeConfirm}
        openStartConfirm={openStartConfirm}
        openCompleteConfirm={openCompleteConfirm}
        reviewedItems={reviewedItems}
        allNonFirmware={allNonFirmware}
        requestWorkOrderDisabledReason={requestWorkOrderDisabledReason}
        completeAllLabel={completeAllLabel}
        countOpenItem={countOpenItem}
        openTaskCount={openTaskCount}
        staleVerdicts={staleVerdicts}
        handleAnalyze={handleAnalyze}
        analyzing={analyzing}
        users={users}
        access={access}
        accessBusy={accessBusy}
        handleGrantAccess={handleGrantAccess}
        handleRevokeAccess={handleRevokeAccess}
        onRequestRevoke={setPendingRevoke}
        isAdmin={hasRole('ADMIN')}
        isOwner={isOwner}
        coders={coders}
        assigning={assigning}
        handleAssignCoder={handleAssignCoder}
        blockedByAssignment={blockedByAssignment}
        onRequestStatusChange={setPendingStatus}
        canStartProduction={canStartProduction}
      />

      {hasFirmwareItems && (
        <section className="panel mb-16">
          <div className="flex justify-between align-center mb-8">
            <h3>Work Order Firmware Details</h3>
             {canEditFirmware && (
              <button
                className="btn btn-secondary btn-sm"
                type="button"
                onClick={() => setFirmwareFormOpen((open) => !open)}
              >
                {firmwareFormOpen ? 'Cancel' : 'Edit'}
              </button>
            )}
          </div>

        {!firmwareFormOpen || !canEditFirmware ? (
          <div className="form-grid">
            <div className="form-row">
              <label>Firmware Name</label>
              <div>{wo.firmware_name || '-'}</div>
            </div>
            <div className="form-row">
              <label>Firmware Version</label>
              <div>{wo.firmware_version || '-'}</div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSaveFirmware}>
            <div className="form-grid">
              <div className="form-row">
                <label htmlFor="work-order-firmware-name">Firmware Name</label>
                <input
                  id="work-order-firmware-name"
                  className="wo-input-text"
                  list="work-order-firmware-name-options"
                  maxLength={200}
                  value={firmwareForm.firmware_name}
                  onChange={(event) => setFirmwareForm((current) => ({ ...current, firmware_name: event.target.value.toUpperCase() }))}
                  disabled={savingFirmware}
                  required
                  placeholder="Select an existing name or enter a new one"
                />
                <datalist id="work-order-firmware-name-options">
                  {firmwareNames.map((name) => <option key={name} value={name} />)}
                </datalist>
              </div>
              <div className="form-row">
                <label htmlFor="work-order-firmware-version">Firmware Version</label>
                <input
                  id="work-order-firmware-version"
                  className="wo-input-text"
                  list="work-order-firmware-version-options"
                  maxLength={100}
                  value={firmwareForm.firmware_version}
                  onChange={(event) => setFirmwareForm((current) => ({ ...current, firmware_version: event.target.value.toUpperCase() }))}
                  disabled={savingFirmware}
                  required
                  placeholder="Select an existing version or enter a new one"
                />
                <datalist id="work-order-firmware-version-options">
                  {firmwareVersions.map((version) => <option key={version} value={version} />)}
                </datalist>
              </div>
            </div>
            <button
              className="btn"
              type="submit"
              disabled={savingFirmware || !firmwareForm.firmware_name.trim() || !firmwareForm.firmware_version.trim()}
            >
              {savingFirmware ? 'Saving...' : 'Save'}
            </button>
          </form>
        )}
        </section>
      )}

      <WOModelSerial 
        wo={wo}
        canEdit={canEdit}
        groups={groups}
        groupsEditable={groupsEditable}
        handleAnalyze={handleAnalyze}
        analyzing={analyzing}
        finalizing={finalizing}
        items={items}
        openAddGroup={openAddGroup}
        openEditGroup={openEditGroup}
        openDeleteGroupConfirm={openDeleteGroupConfirm}
        showAddGroup={showAddGroup}
        editingGroupId={editingGroupId}
        handleSubmitGroup={handleSubmitGroup}
        groupForm={groupForm}
        handleGroupFormChange={handleGroupFormChange}
        cancelGroupForm={cancelGroupForm}
      />

      <WOEstimationPreview
        items={items}
        totalEstimatedHours={wo.total_estimated_hours}
        groups={groups}
        firmwareName={wo.firmware_name}
        firmwareVersion={wo.firmware_version}
        canEdit={canEdit}
        itemsEditable={itemsEditable}
        canCorrectDecisions={isCoder && !blockedByAssignment && !['PRODUCTION', 'READY_TO_CLOSE', 'COMPLETED'].includes(wo.status)}
        correctionLevels={correctionLevels}
        correctionForm={correctionForm}
        correctingItemId={correctingItemId}
        beginCorrection={beginCorrection}
        cancelCorrection={cancelCorrection}
        updateCorrectionForm={updateCorrectionForm}
        saveCorrection={saveCorrection}
        showAddItemForm={showAddItemForm}
        openAddItem={openAddItem}
        handleAddItem={handleAddItem}
        itemForm={itemForm}
        handleItemChange={handleItemChange}
        editingItemId={editingItemId}
        handleEditItem={handleEditItem}
        handleUpdateItem={handleUpdateItem}
        cancelEdit={cancelEdit}
        handleDeleteItem={handleDeleteItem}
        openDeleteItemConfirm={openDeleteItemConfirm}
      />

      <WOComments woId={wo.id} canComment={canComment} />
      {blockedByAssignment && (
        <div className="panel" style={{ marginTop: 12 }}>
          <div className="text-muted">Read-only: this work order is assigned to another coder.</div>
        </div>
      )}

      <WOProductionNotes 
        wo={wo}
        canAct={isCoder && !blockedByAssignment}
        productionTasks={productionTasks}
        handleCompleteTask={handleCompleteTask}
        savingTaskId={savingTaskId}
        notes={notes}
        setNotes={setNotes}
        editing={editing}
        setEditing={setEditing}
        handleSaveNotes={handleSaveNotes}
        savingNotes={savingNotes}
      />

      <ConfirmModal
        isOpen={finalizeConfirm}
        onClose={closeFinalizeConfirm}
        onConfirm={handleFinalize}
        title={allNonFirmware ? 'Complete Work Order?' : 'Request Work Order?'}
        message={allNonFirmware
          ? 'This work order has no firmware-related items. Confirming will complete it directly without any obligation with Firmware Engineer. This action is irreversible.'
          : 'Are you sure you want to request this work order? requested work order cannot be changed. This action cannot be undone.'}
        confirmLabel={allNonFirmware ? 'Complete Work Order' : 'Request'}
        loading={finalizing}
        confirmVariant="primary"
      />
      <ConfirmModal
        isOpen={startConfirm}
        onClose={closeStartConfirm}
        onConfirm={handleStartProduction}
        title="Move to Production?"
        message="Are you sure you want to move this work order to production?"
        confirmLabel="Start Production"
        loading={startingProduction}
      />
      <ConfirmModal
        isOpen={completeConfirm}
        onClose={closeCompleteConfirm}
        onConfirm={handleCompleteProduction}
        title="Finalize Work Order?"
        message="Are you sure you want to finalize this work order?"
        confirmLabel="Finalize"
        loading={completing}
      />
      <ConfirmModal
        isOpen={correctionConfirmOpen}
        onClose={cancelCorrection}
        onConfirm={confirmCorrection}
        title="Correct classification?"
        message={correctionConfirmMessage}
        confirmLabel="Save"
        loading={correctingItemId != null}
      />
      <ConfirmModal
        isOpen={!!(deleteItemConfirm && deleteItemConfirm.open)}
        onClose={closeDeleteItemConfirm}
        onConfirm={() => handleDeleteItem(deleteItemConfirm.itemId)}
        title="Delete item"
        message="Are you sure you want to delete this item?"
        confirmLabel="Delete"
        cancelLabel="Cancel"
        confirmVariant="danger"
      />
      <ConfirmModal
        isOpen={deleteGroupConfirm.open}
        onClose={closeDeleteGroupConfirm}
        onConfirm={handleDeleteGroup}
        title="Delete serial number?"
        message="Are you sure you want to delete this serial number?"
        confirmLabel="Delete"
        cancelLabel="Cancel"
        confirmVariant="danger"
        loading={deletingGroup}
      />
      <ConfirmModal
        isOpen={!!pendingStatus}
        onClose={() => setPendingStatus(null)}
        onConfirm={() => {
          const next = pendingStatus;
          setPendingStatus(null);
          handleAdminStatusChange(next);
        }}
        title="Change status?"
        message={pendingStatus
          ? `Change work order status from ${statusBadgeMeta(wo.status).label} to ${statusBadgeMeta(pendingStatus).label}?`
          : ''}
        confirmLabel="Change"
        loading={changingStatus}
      />
      <ConfirmModal
        isOpen={!!pendingRevoke}
        onClose={() => setPendingRevoke(null)}
        onConfirm={() => {
          const target = pendingRevoke;
          setPendingRevoke(null);
          if (target) handleRevokeAccess(target.user_id);
        }}
        title="Remove access?"
        message={pendingRevoke
          ? `Remove access for ${pendingRevoke.full_name || pendingRevoke.username} to this work order?`
          : ''}
        confirmLabel="Remove"
        confirmVariant="danger"
        loading={!!pendingRevoke && accessBusy === pendingRevoke.user_id}
      />
    </div>
  );
}

