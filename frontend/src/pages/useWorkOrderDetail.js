import { useEffect, useState, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import useWOAccess from '../hooks/work-order/useWOAccess';
import useWOAnalysis from '../hooks/work-order/useWOAnalysis';
import useWOModelSerial from '../hooks/work-order/useWOModelSerial';
import useWOProductionNotes from '../hooks/work-order/useWOProductionNotes';

const emptyItemForm = { title: '', quantity: 1, documentation_readiness: '' };

export default function useWorkOrderDetail() {
  const { id } = useParams();
  const { user, hasRole } = useAuth();
  const [wo, setWo] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  
  const [finalizing, setFinalizing] = useState(false);
  const [startingProduction, setStartingProduction] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [changingStatus, setChangingStatus] = useState(false);
  const [pendingStatus, setPendingStatus] = useState(null);
  const [itemForm, setItemForm] = useState(emptyItemForm);
  const [firmwareForm, setFirmwareForm] = useState({ firmware_name: '', firmware_version: '' });
  const [firmwareCatalog, setFirmwareCatalog] = useState([]);
  const [savingFirmware, setSavingFirmware] = useState(false);
  const [editingItemId, setEditingItemId] = useState(null);
  const [showAddItemForm, setShowAddItemForm] = useState(false);
  const [correctionLevels, setCorrectionLevels] = useState([]);
  const [correctionForm, setCorrectionForm] = useState(null);
  const [correctingItemId, setCorrectingItemId] = useState(null);
  const [correctionConfirmOpen, setCorrectionConfirmOpen] = useState(false);
  const [coders, setCoders] = useState([]);
  const [assigning, setAssigning] = useState(false);

  useEffect(() => {
    if (!hasRole('CODER')) return;
    api.get('/complexity-levels')
      .then((res) => setCorrectionLevels((res.data.data || []).filter((level) => level.is_active && /^L[0-5]$/.test(level.code))))
      .catch((err) => setError(err.response?.data?.message || 'Failed to load complexity levels'));
  }, []);

  useEffect(() => {
    if (!hasRole('ADMIN') && !hasRole('CODER')) return;
    api.get('/complexity-levels/firmware-catalog')
      .then((res) => setFirmwareCatalog(Array.isArray(res.data.data) ? res.data.data : []))
      .catch((err) => setError(err.response?.data?.message || 'Failed to load firmware catalog'));
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await api.get(`/work-orders/${id}`);
      setWo(res.data.data);
      setFirmwareForm({
        firmware_name: res.data.data.firmware_name || '',
        firmware_version: res.data.data.firmware_version || '',
      });
      setNotes(res.data.data.notes || '');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load work order');
    } finally {
      setLoading(false);
    }
  }, [id]);

  const { analyzing, setAnalysis, handleAnalyze } = useWOAnalysis(id, load, setMessage, setError);
  const { access, accessBusy, users, handleGrantAccess, handleRevokeAccess, pendingRevoke, setPendingRevoke } = useWOAccess(id, setMessage, setError);
  const {
    groupForm, editingGroupId, showAddGroup, handleGroupFormChange, openAddGroup, openEditGroup,
    cancelGroupForm, handleSubmitGroup, handleDeleteGroup, deleteGroupConfirm, deletingGroup,
    openDeleteGroupConfirm, closeDeleteGroupConfirm,
  } = useWOModelSerial(id, load, setMessage, setError);
  const { savingTaskId, notes, setNotes, savingNotes, editing, setEditing, handleCompleteTask, handleSaveNotes } = useWOProductionNotes(id, wo?.notes, setMessage, setError);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!hasRole('ADMIN')) return;
    api.get('/users/coder')
      .then((res) => setCoders(Array.isArray(res.data.data) ? res.data.data : []))
      .catch(() => setCoders([]));
  }, [hasRole]);

  const handleAssignCoder = async (value) => {
    setError('');
    setAssigning(true);
    try {
      await api.put(`/work-orders/${id}/assign`, { coder_id: value ? Number(value) : null });
      setMessage(value ? 'Work order assigned' : 'Work order unassigned');
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update assignment');
    } finally {
      setAssigning(false);
    }
  };

  const handleSaveFirmware = async (event) => {
    event.preventDefault();
    setError('');
    setMessage('');
    setSavingFirmware(true);
    try {
      await api.put(`/work-orders/${id}/firmware`, {
        firmware_name: firmwareForm.firmware_name.trim(),
        firmware_version: firmwareForm.firmware_version.trim(),
      });
      setMessage('Work order firmware updated');
      await load();
      return true;
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update firmware details');
      return false;
    } finally {
      setSavingFirmware(false);
    }
  };

  const isAdmin = hasRole('ADMIN');
  const isOwner = !!wo && Number(wo.created_by) === Number(user?.id);
  const isGranted = !!wo && access.some((a) => Number(a.user_id) === Number(user?.id));
  const canManageAccess = isAdmin || isOwner;
  const canEdit = isAdmin || isOwner || isGranted;

    const capitalizeWords = (value = '') =>
    value
        .trim()
        .toLowerCase()
        .replace(/\b\w/g, (character) => character.toUpperCase());

  const handleItemChange = (event) => {
    setItemForm({ ...itemForm, [event.target.name]: event.target.value });
  };

  const openAddItem = () => {
    setEditingItemId(null);
    setItemForm({ ...emptyItemForm });
    setShowAddItemForm(true);
  };

  const handleAddItem = async (event) => {
    event.preventDefault();
    setError('');
    try {
      await api.post(`/work-orders/${id}/items`, {
        ...itemForm,
        title: capitalizeWords(itemForm.title),
        quantity: parseInt(itemForm.quantity, 10) || 1,
        documentation_readiness: itemForm.documentation_readiness || null,
        });
      setItemForm(emptyItemForm);      
      setAnalysis(null);
      setShowAddItemForm(false);
      setMessage('Item added');
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to add item');
    }
  };

  const handleEditItem = (item) => {
    setShowAddItemForm(false);
    setEditingItemId(item.id);
    setItemForm({
      title: item.title,
      quantity: item.quantity,
      documentation_readiness: item.documentation_readiness || '',
    });
  };

  const handleUpdateItem = async (event) => {
    event.preventDefault();
    setError('');
    try {
      await api.put(`/work-orders/items/${editingItemId}`, {
        title: capitalizeWords(itemForm.title),
        quantity: parseInt(itemForm.quantity, 10) || 1,
        documentation_readiness: itemForm.documentation_readiness || null,
      });
      setEditingItemId(null);
      setItemForm(emptyItemForm);
      setAnalysis(null);
      setMessage('Item updated');
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update item');
    }
  };

  const cancelEdit = () => {
    setEditingItemId(null);
    setShowAddItemForm(false);
    setItemForm(emptyItemForm);
  };

  const handleDeleteItem = async (itemId) => {
    const id = itemId ?? deleteItemConfirm.itemId;
    if (id == null) { closeDeleteItemConfirm(); return; }
    setError('');
    try {
      await api.delete(`/work-orders/items/${id}`);
      setAnalysis(null);
      setMessage('Item deleted');
      closeDeleteItemConfirm();
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to delete item');
      closeDeleteItemConfirm();
    }
  };

  const beginCorrection = (item) => {
    setCorrectionForm({
      itemId: item.id,
      complexityLevelId: String(item.complexity_level_id || ''),
      reason: '',
    });
  };

  const cancelCorrection = () => {
    setCorrectionConfirmOpen(false);
    setCorrectionForm(null);
  };

  const updateCorrectionForm = (patch) => {
    setCorrectionForm((current) => current ? { ...current, ...patch } : current);
  };

  const saveCorrection = async (item) => {
    if (!correctionForm || Number(correctionForm.itemId) !== Number(item.id)) return;
    const level = correctionLevels.find((candidate) => String(candidate.id) === correctionForm.complexityLevelId);
    if (!level) return;
    setCorrectionConfirmOpen(true);
  };

  const confirmCorrection = async () => {
    if (!correctionForm) return;
    const item = (wo?.items || []).find((candidate) => Number(candidate.id) === Number(correctionForm.itemId));
    const level = correctionLevels.find((candidate) => String(candidate.id) === correctionForm.complexityLevelId);
    if (!item || !level) return;
    setError('');
    setCorrectingItemId(item.id);
    try {
      await api.put(`/work-orders/items/${item.id}/review-correction`, {
        complexity_level_id: Number(level.id),
        reason: correctionForm.reason.trim() || undefined,
      });
      setCorrectionConfirmOpen(false);
      setCorrectionForm(null);
      setMessage(`Decision corrected to ${level.code}`);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to correct classification');
      if (err.response?.status === 409) await load();
    } finally {
      setCorrectingItemId(null);
    }
  };

  const correctionConfirmMessage = (() => {
    if (!correctionForm) return '';
    const item = (wo?.items || []).find((candidate) => Number(candidate.id) === Number(correctionForm.itemId));
    const level = correctionLevels.find((candidate) => String(candidate.id) === correctionForm.complexityLevelId);
    return item && level
      ? `Change ${item.title} from ${item.complexity_code || 'unassigned'} to ${level.code}?`
      : '';
  })();

  const woModelCode = wo && wo.groups && wo.groups.length > 0 ? wo.groups[0].machine_model_code || '' : '';
  const [finalizeConfirm, setFinalizeConfirm] = useState(false);
  const [startConfirm, setStartConfirm] = useState(false);
  const [completeConfirm, setCompleteConfirm] = useState(false);
  const [deleteItemConfirm, setDeleteItemConfirm] = useState({ open: false, itemId: null });
  const openDeleteItemConfirm = (itemId) => setDeleteItemConfirm({ open: true, itemId });
  const closeDeleteItemConfirm = () => setDeleteItemConfirm({ open: false, itemId: null });
  
  const openFinalizeConfirm = () => setFinalizeConfirm(true);
  const closeFinalizeConfirm = () => { if (finalizing) return; setFinalizeConfirm(false); };
  const openStartConfirm = () => setStartConfirm(true);
  const closeStartConfirm = () => { if (startingProduction) return; setStartConfirm(false); };
  const openCompleteConfirm = () => setCompleteConfirm(true);
  const closeCompleteConfirm = () => { if (completing) return; setCompleteConfirm(false); };


  const handleFinalize = async () => {
    setError('');
    setMessage('');
    setFinalizing(true);
    try {
      const response = await api.post(`/work-orders/${id}/finalize`);
      setMessage(response.data?.data?.work_order?.status === 'COMPLETED'
        ? 'Work order completed; no firmware production was required'
        : 'Work order finalized');
      await load();
      setFinalizeConfirm(false);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to finalize work order');
    } finally {
      setFinalizing(false);
    }
  };

  const handleStartProduction = async () => {
    setError('');
    setMessage('');
    setStartingProduction(true);
    try {
      await api.post(`/work-orders/${id}/production`);
      setMessage('Work order moved to production');
      await load();
      setStartConfirm(false);
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to start production';
      if (msg === 'This work order is assigned to another coder') {
        alert('You do not have access to take action on this work order (assigned to another coder).');
      } else {
        setError(msg);
      }
      if (err.response?.status === 409) { await load(); }
    } finally {
      setStartingProduction(false);
    }
  };

  const handleCompleteProduction = async () => {
    setError('');
    setMessage('');
    setCompleting(true);
    try {
      await api.post(`/work-orders/${id}/production/complete`);
      setMessage('Work order submitted for admin closure');
      await load();
      setCompleteConfirm(false);
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to complete work order';
      if (msg === 'This work order is assigned to another coder') {
        alert('You do not have access to take action on this work order (assigned to another coder).');
      } else {
        setError(msg);
      }
      if (err.response?.status === 409) { await load(); }
    } finally {
      setCompleting(false);
    }
  };

  const handleAdminStatusChange = async (newStatus) => {
    if (!isAdmin || !wo || !newStatus || newStatus === wo.status || changingStatus) return;
    setError('');
    setMessage('');
    setChangingStatus(true);
    try {
      await api.put(`/work-orders/${id}/admin-status`, { status: newStatus });
      setMessage(`Work order status changed to ${newStatus}`);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to change work order status');
    } finally {
      setChangingStatus(false);
    }
  };


  return {
    wo,
    error,
    loading,
    analyzing,
    finalizing,
    startingProduction,
    completing,
    savingTaskId,
    message,
    itemForm,
    firmwareForm,
    firmwareCatalog,
    setFirmwareForm,
    savingFirmware,
    handleSaveFirmware,
    editingItemId,
    showAddItemForm,
    groupForm,
    editingGroupId,
    showAddGroup,
    access,
    accessBusy,
    users,
    notes,
    setNotes,
    savingNotes,
    editing,
    setEditing,
    handleSaveNotes,
    canEdit,
    canManageAccess,
    coders,
    assigning,
    handleAssignCoder,
    handleItemChange,
    openAddItem,
    handleAddItem,
    handleEditItem,
    handleUpdateItem,
    cancelEdit,
    handleDeleteItem,
    correctionLevels,
    correctionForm,
    correctingItemId,
    correctionConfirmOpen,
    correctionConfirmMessage,
    beginCorrection,
    cancelCorrection,
    updateCorrectionForm,
    saveCorrection,
    confirmCorrection,
    handleGroupFormChange,
    openAddGroup: () => openAddGroup(woModelCode),
    openEditGroup,
    cancelGroupForm,
    handleSubmitGroup,
    handleDeleteGroup,
    deleteGroupConfirm,
    deletingGroup,
    openDeleteGroupConfirm,
    closeDeleteGroupConfirm,
    handleAnalyze,
    handleFinalize,
    handleStartProduction,
    handleCompleteProduction,
    changingStatus,
    pendingStatus,
    setPendingStatus,
    handleAdminStatusChange,
    finalizeConfirm,
    startConfirm,
    completeConfirm,  
    openFinalizeConfirm,
    closeFinalizeConfirm,
    openStartConfirm,
    closeStartConfirm,
    openCompleteConfirm,
    closeCompleteConfirm,
    handleCompleteTask: (taskId, completed) => handleCompleteTask(taskId, completed, load),
    handleGrantAccess,
    handleRevokeAccess,
    pendingRevoke,
    setPendingRevoke,
    deleteItemConfirm,
    openDeleteItemConfirm,
    closeDeleteItemConfirm,
    isAdmin: hasRole('ADMIN'),
  };
}