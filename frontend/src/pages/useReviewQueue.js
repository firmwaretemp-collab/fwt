import { useEffect, useState } from 'react';
import api from '../api/client';

export default function useReviewQueue() {
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [levels, setLevels] = useState([]);
  const [selections, setSelections] = useState({});
  const [assistResponses, setAssistResponses] = useState({});
  const [keywordInputs, setKeywordInputs] = useState({});
  const [firmwareNames, setFirmwareNames] = useState({});
  const [firmwareVersions, setFirmwareVersions] = useState({});
  const firmwareNamesFor = (item) => {
    const raw = firmwareNames[item.item_id] ?? (item.firmware_names || []).join(', ');
    return raw.split(',').map((value) => value.trim()).filter(Boolean);
  };
  const firmwareVersionFor = (item) => firmwareVersions[item.item_id]?.trim() || '';
  const setLevelSelection = (item, levelId) => {
    setSelections((current) => ({ ...current, [item.item_id]: String(levelId || '') }));

    const selectedLevel = levels.find(
      (level) => String(level.id) === String(levelId)
    );
    if (!selectedLevel || selectedLevel.code === 'L0') {
      setFirmwareNames((current) => ({ ...current, [item.item_id]: '' }));
      setFirmwareVersions((current) => ({ ...current, [item.item_id]: '' }));
    }
  };
  const [reviewing, setReviewing] = useState(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  useEffect(() => {
    const load = async () => {
      try {
        const [queueRes, levelsRes] = await Promise.all([
          api.get('/work-orders/review-queue', { params: { page } }),
          api.get('/complexity-levels'),
        ]);
        setItems(queueRes.data.data.items);
        setTotalPages(queueRes.data.data.totalPages);
        setLevels(levelsRes.data.data.filter((level) => /^L[0-5]$/.test(level.code)));
      } catch (err) {
        setError(err.response?.data?.message || 'Failed to load review queue');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [page]);

  const review = async (item) => {
    const complexity_level_id = Number(selections[item.item_id]);
    if (!complexity_level_id) return;
    if (item.assist_kb_code && !(assistResponses[item.item_id] || item.assist_response)) return;
    const selectedLevel = levels.find((level) => String(level.id) === String(complexity_level_id));
    const isFirmware = selectedLevel && selectedLevel.code !== 'L0';
    setError('');
    setReviewing(item.item_id);
    try {
      await api.post(`/work-orders/items/${item.item_id}/review`, {
        complexity_level_id,
        keywords: keywordInputs[item.item_id]?.trim() || undefined,
        semantic_assist_response: item.assist_kb_code ? (assistResponses[item.item_id] || item.assist_response || undefined) : undefined,
        firmware_names: isFirmware ? firmwareNamesFor(item) : [],
        firmware_version: isFirmware ? (firmwareVersionFor(item) || undefined) : undefined,
      });
      setItems((current) => {
        const remaining = current.filter((currentItem) => currentItem.item_id !== item.item_id);
        // ponytail: reviewed page fully drained on page > 1 → step back one page (cheap guard, no refetch needed)
        if (remaining.length === 0 && page > 1) setPage(page - 1);
        return remaining;
      });
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to confirm review';
      if (msg === 'This work order is assigned to another coder') {
        alert('You do not have access to review items for this work order (assigned to another coder).');
        // Remove this item from queue
        setItems((current) => {
          const remaining = current.filter((currentItem) => currentItem.item_id !== item.item_id);
          if (remaining.length === 0 && page > 1) setPage(page - 1);
          return remaining;
        });
      } else {
        setError(msg);
      }
    } finally {
      setReviewing(null);
    }
  };

  const acceptAssist = (item) => {
    setAssistResponses({ ...assistResponses, [item.item_id]: 'ACCEPTED' });
    if (item.assist_complexity_level_id
      && levels.some((level) => String(level.id) === String(item.assist_complexity_level_id))) {
      setLevelSelection(item, item.assist_complexity_level_id);
    }
  };

  const ignoreAssist = (item) => {
    setAssistResponses({ ...assistResponses, [item.item_id]: 'IGNORED' });
  };

  const assistPending = (item) => !!(item.assist_kb_code && !(assistResponses[item.item_id] || item.assist_response));

  const canConfirm = (item) => {
    const selected = levels.find((level) => String(level.id) === String(selections[item.item_id]));
    const needsFirmware = selected && selected.code !== 'L0';
    return !!(selections[item.item_id] && !assistPending(item)
      && (!needsFirmware || (firmwareNamesFor(item).length > 0 && firmwareVersionFor(item).length > 0)));
  };

  return {
    items,
    error,
    loading,
    levels,
    selections,
    setLevelSelection,
    assistResponses,
    acceptAssist,
    ignoreAssist,
    assistPending,
    canConfirm,
    keywordInputs,
    setKeywordInputs,
    firmwareNames,
    setFirmwareNames,
    firmwareVersions,
    setFirmwareVersions,
    reviewing,
    review,
    setError,
    page,
    setPage,
    totalPages,
  };
}
