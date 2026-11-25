import { useEffect, useState } from 'react';
import api from '../api/client';

export default function usePendingReview() {
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [woFilter, setWoFilter] = useState('');
  const [versionFilter, setVersionFilter] = useState('');
  const [firmwareVersionOptions, setFirmwareVersionOptions] = useState([]);

  useEffect(() => {
    const load = async () => {
      try {
        const [res, levelsRes] = await Promise.all([
          api.get('/work-orders/pending-review', {
            params: { page, wo: woFilter, firmware_version: versionFilter },
          }),
          api.get('/complexity-levels'),
        ]);
        setItems(res.data.data.items);
        setTotalPages(res.data.data.totalPages);
        setFirmwareVersionOptions([
          ...new Set(
            levelsRes.data.data
              .filter((level) => /^L[0-5]$/.test(level.code))
              .flatMap((level) => level.firmware_versions || [])
          ),
        ]);
      } catch (err) {
        setError(err.response?.data?.message || 'Failed to load pending review items');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [page, woFilter, versionFilter]);

  return {
    items,
    error,
    loading,
    page,
    setPage,
    totalPages,
    woFilter,
    setWoFilter,
    versionFilter,
    setVersionFilter,
    firmwareVersionOptions,
  };
}
