import { useEffect, useState, useMemo, useCallback } from 'react';
import api from '../api/client';

const CLASSIFICATION_STATUS_LABELS = {
  CLASSIFIED: 'Classified',
  NON_FIRMWARE: 'Non-Firmware',
  CODER_REVIEW: 'Coder Review',
  PENDING: 'Pending',
};

const KPI_FIELDS = ['pending_review', 'pending_hours', 'completed', 'completed_hours', 'overdue'];
const matchesMachineModel = (row, selectedCode) => selectedCode === 'ALL'
  || (row.machine_model_code || '').split('; ').includes(selectedCode);
const isNumericValue = (value) => (
  (typeof value === 'number' && Number.isFinite(value))
  || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)))
);
const isValidKpis = (kpis) => KPI_FIELDS.every((field) => isNumericValue(kpis?.[field]));

const initialFilters = {
  search: '',
  complexityFilter: 'ALL',
  classificationStatusFilter: 'ALL',
  modelFilter: 'ALL',
  statusFilter: 'ALL',
  dateFrom: '',
  dateTo: '',
};




export default function useCoderDashboard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState(initialFilters);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [workOrderPage, setWorkOrderPage] = useState(1);

  useEffect(() => {
    setWorkOrderPage(1);
  }, [filters.search, filters.statusFilter, filters.complexityFilter, filters.modelFilter, filters.classificationStatusFilter, filters.dateFrom, filters.dateTo]);

  useEffect(() => {
    setLoading(true);
    setError('');
    const load = async () => {
      try {
        const res = await api.get('/coder-dashboard', {
          params: {
            work_order_page: workOrderPage,
            work_order_search: filters.search,
            work_order_status: filters.statusFilter,
            complexity: filters.complexityFilter,
            classification_status: filters.classificationStatusFilter,
            machine_model_code: filters.modelFilter === 'ALL' ? '' : filters.modelFilter,
            date_from: filters.dateFrom,
            date_to: filters.dateTo,
          },
        });
        const dashboard = res.data?.data;
        if (!res.data?.success || !dashboard || !isValidKpis(dashboard.kpis)) {
          throw new Error('Invalid coder dashboard KPI response');
        }
        setData(dashboard);
      } catch (err) {
        setError(err.response?.data?.message || err.message || 'Failed to load dashboard');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [workOrderPage, filters.search, filters.statusFilter, filters.complexityFilter, filters.classificationStatusFilter, filters.modelFilter, filters.dateFrom, filters.dateTo]);

  const setFilter = useCallback((key, value) => {
    setFilters((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'classificationStatusFilter' || key === 'statusFilter') next.complexityFilter = 'ALL';
      return next;
    });
  }, []);

  const clearFilters = useCallback(() => {
    setFilters(initialFilters);
  }, []);

  const reviewQueue = data?.review_queue || [];
  const workQueue = data?.work_queue || [];

  const workOrderQueue = data?.work_order_queue?.items || [];
  const workOrderQueueTotal = data?.work_order_queue?.total || 0;
  const workOrderQueueTotalPages = Math.max(1, Math.ceil(workOrderQueueTotal / 10));

  const uniqueComplexities = useMemo(() => {
    const matches = (r) => {
      const cls = r.classification_status ?? r.status;
      if (filters.classificationStatusFilter !== 'ALL' && cls !== filters.classificationStatusFilter) return false;
      if (filters.statusFilter !== 'ALL' && r.work_order_status !== filters.statusFilter) return false;
      return true;
    };
    const set = new Set(
      [...reviewQueue, ...workQueue].filter(matches).map((r) => r.complexity_code).filter(Boolean)
    );
    return [...set].sort();
  }, [reviewQueue, workQueue, filters.classificationStatusFilter, filters.statusFilter]);

  const filteredReviewQueue = useMemo(() => {
    return reviewQueue.filter((r) => {
      if (filters.search) {
        const q = filters.search.toLowerCase();
        const matchSearch = r.wo_number.toLowerCase().includes(q)
          || r.title.toLowerCase().includes(q)
          || r.item_number.toLowerCase().includes(q);
        if (!matchSearch) return false;
      }
      if (filters.complexityFilter !== 'ALL' && r.complexity_code !== filters.complexityFilter) return false;
      if (!matchesMachineModel(r, filters.modelFilter)) return false;
      if (filters.confidenceMin && (r.confidence_score == null || r.confidence_score < Number(filters.confidenceMin))) return false;
      if (filters.confidenceMax && (r.confidence_score == null || r.confidence_score > Number(filters.confidenceMax))) return false;
      if (filters.dateFrom && new Date(r.created_at) < new Date(filters.dateFrom)) return false;
      if (filters.dateTo && new Date(r.created_at) > new Date(filters.dateTo + 'T23:59:59')) return false;
      return true;
    });
  }, [reviewQueue, filters]);

  const filteredWorkQueue = useMemo(() => {
    return workQueue.filter((r) => {
      if (filters.search) {
        const q = filters.search.toLowerCase();
        const matchSearch = r.wo_number.toLowerCase().includes(q)
          || r.title.toLowerCase().includes(q)
          || r.item_number.toLowerCase().includes(q)
          || (r.description || '').toLowerCase().includes(q);
        if (!matchSearch) return false;
      }
      if (filters.complexityFilter !== 'ALL' && r.complexity_code !== filters.complexityFilter) return false;
      if (!matchesMachineModel(r, filters.modelFilter)) return false;
      if (filters.statusFilter !== 'ALL' && r.work_order_status !== filters.statusFilter) return false;
      if (filters.dateFrom && new Date(r.created_at) < new Date(filters.dateFrom)) return false;
      if (filters.dateTo && new Date(r.created_at) > new Date(filters.dateTo + 'T23:59:59')) return false;
      return true;
    });
  }, [workQueue, filters]);

  const matchingCount = filteredReviewQueue.length + filteredWorkQueue.length;
  const totalCount = reviewQueue.length + workQueue.length;
  const hasActiveFilters = filters.search || filters.complexityFilter !== 'ALL'
    || filters.confidenceMin || filters.confidenceMax
    || filters.modelFilter !== 'ALL' || filters.statusFilter !== 'ALL'
    || filters.dateFrom || filters.dateTo;

  const dashboardKpis = useMemo(() => Object.fromEntries(
    KPI_FIELDS.map((field) => [field, Number(data?.kpis?.[field])])
  ), [data]);

  const filteredWorkload = useMemo(() => {
    // Hours are per work order (highest item estimate), not per item — same rule as ETA and WO list.
    const byWorkOrder = new Map(filteredWorkQueue.map((r) => [r.work_order_id, r]));
    const rows = [...byWorkOrder.values()];
    const queued = 0;
    const inProgress = rows.filter((r) => r.work_order_status === 'ANALYZED').reduce((s, r) => s + r.work_hours, 0);
    const completed = rows.filter((r) => ['FINALIZED', 'PRODUCTION', 'COMPLETED'].includes(r.work_order_status)).reduce((s, r) => s + r.work_hours, 0);
    return { queued_hours: queued, in_progress_hours: inProgress, completed_hours: completed };
  }, [filteredWorkQueue]);



  return {
    data,
    error,
    loading,
    filters,
    showAdvanced,
    setShowAdvanced,
    setFilter,
    clearFilters,
    filteredReviewQueue,
    filteredWorkQueue,
    dashboardKpis,
    filteredWorkload,
    matchingCount,
    totalCount,
    hasActiveFilters,
    uniqueComplexities,
    uniqueModels: data?.options?.models || [],
    workOrderQueue,
    workOrderQueueTotal,
    workOrderQueueTotalPages,
    workOrderPage,
    setWorkOrderPage,
    CLASSIFICATION_STATUS_LABELS,
  };
}
