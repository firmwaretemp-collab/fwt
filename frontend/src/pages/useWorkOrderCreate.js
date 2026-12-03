import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api/client';


const emptyForm = {
  wo_number: '',
  customer: '',
  model: '',
  serial_numbers: '',
  itemsText: '',
  revision: 0,
};

const capitalizeWords = (value = '') =>
  String(value)
    .trim()
    .toLowerCase()
    .replace(/\b\w/g, (character) => character.toUpperCase());

export default function useWorkOrderCreate() {
  const navigate = useNavigate();
  const [form, setForm] = useState(emptyForm);
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [duplicate, setDuplicate] = useState(null);
  const [permissionError, setPermissionError] = useState('');

  const handleChange = (event) => {
    const value = event.target.name === 'model' || event.target.name === 'serial_numbers'
      ? event.target.value.toUpperCase()
      : event.target.value;
    setForm({ ...form, [event.target.name]: value });
    setFieldErrors((current) => ({ ...current, [event.target.name]: '' }));
  };

  const buildBody = () => {
    const serialNumbers = (form.serial_numbers || '')
      .split(',')
      .map((sn) => sn.trim().toUpperCase())
      .filter(Boolean);

    const groups = serialNumbers.map((serial_number) => ({
      machine_model_id: form.model.trim().toUpperCase(),
      serial_number,
    }));

    const itemsText = form.itemsText || '';
    const splitByNewline = itemsText.includes('\n') || itemsText.includes('\r');
    let rawItems = [];
    if (splitByNewline) {
      rawItems = itemsText
        .split(/\r?\n/)
        .map((title) => title.replace(/^\s*\d+[.)]?\s*/, '').trim())
        .map((title) => (title.startsWith('.') || title.startsWith(')') ? title.slice(1).trim() : title))
        .filter(Boolean);
    } else {
      rawItems = itemsText
        .split(',')
        .map((title) => title.replace(/^\s*\d+[.)]?\s*/, '').trim())
        .map((title) => (title.startsWith('.') || title.startsWith(')') ? title.slice(1).trim() : title))
        .filter(Boolean);
    }
    const items = rawItems.map((title) => {
      let clean = String(title).trim();
      // Use backend logic exactly: sum ALL multipliers anywhere; keep title intact
      const MULT_RE = /(?<![\w./:\-])(\d+)\s*[xX](?![\w./:\-%])/g;
      const matches = [...clean.matchAll(MULT_RE)];
      if (matches.length) {
        const total = matches.reduce((s, mm) => s + (parseInt(mm[1], 10) || 0), 0);
        if (total > 0) {
          return {
            title: capitalizeWords(clean),
            quantity: total,
          };
        }
      }
      // Generic fallback: first count not unit-followed (frontend has no next word; keep safe)
      const COUNT_RE = /(?<![\w./:\-])(\d+)(?![\w./:\-%])/g;
      for (const mm of clean.matchAll(COUNT_RE)) {
        const v = parseInt(mm[1], 10) || 0;
        if (v < 1) continue;
        if (/(AMP|AMPS|VAC|VDC|HZ|KHZ|MHZ|MM|CM|METER|FEET|INCH|LB|LBS|KG|G|PSI|BAR|RA|%)/i.test(clean.slice((mm.index || 0) + mm[0].length))) continue;
        return { title: capitalizeWords(clean), quantity: v };
      }
      return { title: capitalizeWords(clean), quantity: 1 };
    });

    return {
      wo_number: form.wo_number.trim().toUpperCase(),
      revision: Number(form.revision) >= 0 ? Number(form.revision) : 0,
      customer: form.customer?.trim() ? capitalizeWords(form.customer) : '',
      groups,
      items,
    };
  };

  const submitCreate = async (extra = {}) => {
    setError('');
    setSaving(true);
    try {
      const response = await api.post('/work-orders', { ...buildBody(), ...extra });
      navigate(`/work-orders/${response.data.data.id}`);
    } catch (err) {
      const body = err.response?.data;
      if (err.response?.status === 409 && body?.data?.code === 'WO_DUPLICATE') {
        setDuplicate(body.data);
        setError('');
        return;
      }
      if (err.response?.status === 403 && body?.data?.code === 'WO_FORBIDDEN') {
        setDuplicate(null);
        setPermissionError(body?.message || "You don't have permission to edit this work order");
        setError('');
        return;
      }
      setError(body?.message || 'Failed to create work order');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    const errors = {};
    if (!form.wo_number.trim()) errors.wo_number = 'WO Number is required.';
    if (!form.model.trim()) errors.model = 'Model Code is required.';
    if (!form.serial_numbers.split(',').some((serial) => serial.trim())) {
      errors.serial_numbers = 'Enter at least one serial number.';
    }
    if (!form.customer.trim()) errors.customer = 'Customer is required.';
    if (!form.itemsText.trim()) errors.itemsText = 'Enter at least one customization item.';

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    await submitCreate();
  };

  const handleConfirmOverwrite = async () => {
    setDuplicate(null);
    await submitCreate({ overwrite: true });
  };

  const handleCancel = () => {
    navigate('/work-orders');
  };

  const handleOpenExisting = () => {
    if (duplicate) navigate(`/work-orders/${duplicate.existing_work_order_id}`);
  };

  const handleDismissDuplicate = () => setDuplicate(null);

  const handleDismissPermission = () => setPermissionError('');

    return {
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
  };
}