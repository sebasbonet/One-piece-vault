import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  BookmarkPlus,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CloudUpload,
  Copy,
  Database,
  ExternalLink,
  FileJson,
  Layers,
  Loader2,
  MessageSquareText,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  Trophy,
  Upload,
  X,
} from 'lucide-react';
import type { SavedDeckInput, TournamentMetaDeck, VaultCard } from '../types';
import { getOptcgFallbackImageUrl } from '../services/optcgService';
import {
  deleteTournamentBatchInCloud,
  FIREBASE_CONSOLE_RULES_URL,
  isFirestorePermissionDenied,
  saveTournamentBatchToCloud,
  subscribeUserTournamentBatches,
  TOURNAMENT_BATCHES_RULE_SNIPPET,
  updateTournamentBatchDateInCloud,
} from '../services/tournamentCloudService';
import { normalizeCardCode } from '../utils/validators';
import {
  aggregateTournamentDecks,
  buildOwnedCardMetaLookup,
  clearTournamentDatabase,
  computeDeckDedupeKey,
  DEFAULT_TOURNAMENT_FILE_NAME,
  DEFAULT_TOURNAMENT_JSON_URL,
  flattenDatabaseDecks,
  formatDisplayDate,
  getDateDaysAgoString,
  getLocalTodayDateString,
  loadTournamentDatabase,
  mergeTournamentBatch,
  parseTournamentJsonPayload,
  removeBatchFromDatabase,
  saveTournamentDatabase,
  sortBatchesNewestFirst,
  toTournamentMetaDeck,
  updateBatchUploadDate,
  type LeaderArchetypeGroup,
  type StoredTournamentBatch,
  type StoredTournamentDatabase,
  type UploadedTournamentDeck,
} from '../utils/tournamentJsonParser';
import { CardArtwork } from './CardArtwork';

interface TournamentsViewProps {
  userId: string;
  ownedCards: VaultCard[];
  onSaveMetaDeck: (input: SavedDeckInput) => Promise<void>;
  onCoachMetaDeck: (deck: TournamentMetaDeck) => void;
  onQuickLookupCode: (cardCode: string) => void;
}

type ArchetypeSortKey = 'metaShare' | 'binderMatch' | 'nameAsc';
type DeckListSortKey = 'binderMatch' | 'newest';
type DateRangePreset = 'all' | '7d' | '14d' | '30d' | 'custom';

interface UploadFeedbackState {
  message: string;
  batchId: string | null;
  uploadDate: string | null;
}

interface PreviewCardState {
  cardCode: string;
  cardName: string;
  imageUrl: string | null;
  color: string;
  subtitle?: string;
}

export function TournamentsView({
  userId,
  ownedCards,
  onSaveMetaDeck,
  onCoachMetaDeck,
  onQuickLookupCode,
}: TournamentsViewProps) {
  const [database, setDatabase] = useState<StoredTournamentDatabase | null>(null);
  const [loadingDefault, setLoadingDefault] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [uploadFeedback, setUploadFeedback] = useState<UploadFeedbackState | null>(null);

  // Cross-device Firestore cloud sync state
  const [cloudStatus, setCloudStatus] = useState<
    'connecting' | 'synced' | 'rules_required' | 'error'
  >('connecting');
  const [cloudBatches, setCloudBatches] = useState<StoredTournamentBatch[] | null>(null);
  const [localNonSampleBatches, setLocalNonSampleBatches] = useState<StoredTournamentBatch[]>([]);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [syncRetryNonce, setSyncRetryNonce] = useState(0);
  const [showRulesSnippet, setShowRulesSnippet] = useState(false);
  const [rulesCopied, setRulesCopied] = useState(false);

  const cloudBatchesRef = useRef<StoredTournamentBatch[] | null>(null);
  const localNonSampleRef = useRef<StoredTournamentBatch[]>([]);
  const cloudStatusRef = useRef<'connecting' | 'synced' | 'rules_required' | 'error'>('connecting');

  useEffect(() => {
    cloudBatchesRef.current = cloudBatches;
  }, [cloudBatches]);

  useEffect(() => {
    localNonSampleRef.current = localNonSampleBatches;
  }, [localNonSampleBatches]);

  useEffect(() => {
    cloudStatusRef.current = cloudStatus;
  }, [cloudStatus]);

  // Paste JSON, Upload History drawer & upload date state
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [uploadsOpen, setUploadsOpen] = useState(false);
  const [uploadDateInput, setUploadDateInput] = useState<string>(() =>
    getLocalTodayDateString(),
  );
  const [confirmDeleteBatchId, setConfirmDeleteBatchId] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Top date/upload filtering, search, region/format, sorting & selection
  const [datePreset, setDatePreset] = useState<DateRangePreset>('all');
  const [customFromDate, setCustomFromDate] = useState<string>(() =>
    getDateDaysAgoString(14),
  );
  const [customToDate, setCustomToDate] = useState<string>(() =>
    getLocalTodayDateString(),
  );
  const [selectedBatchId, setSelectedBatchId] = useState<string>('all');

  const [searchQuery, setSearchQuery] = useState('');
  const [leaderFilter, setLeaderFilter] = useState<string>('All');
  const [regionFilter, setRegionFilter] = useState<string>('All');
  const [formatFilter, setFormatFilter] = useState<string>('All');
  const [sortBy, setSortBy] = useState<ArchetypeSortKey>('metaShare');

  const [selectedLeaderCode, setSelectedLeaderCode] = useState<string | null>(null);
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [deckListSort, setDeckListSort] = useState<DeckListSortKey>('binderMatch');
  const [detailTab, setDetailTab] = useState<'lists' | 'consensus'>('lists');
  const [cardFilter, setCardFilter] = useState<'all' | 'missing' | 'owned'>('all');

  // Action feedback states
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savedKeys, setSavedKeys] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [previewCard, setPreviewCard] = useState<PreviewCardState | null>(null);

  // Live binder ownership + metadata lookup
  const { qtyMap, metaMap } = useMemo(
    () => buildOwnedCardMetaLookup(ownedCards),
    [ownedCards],
  );

  // Helper: combine cloud batches with any local-only batches not yet in cloud
  const computeUnsyncedLocal = (
    localList: StoredTournamentBatch[],
    cloudList: StoredTournamentBatch[],
  ): StoredTournamentBatch[] => {
    const cloudIds = new Set(cloudList.map((b) => b.id));
    const cloudDeckKeys = new Set<string>();
    for (const batch of cloudList) {
      for (const deck of batch.decks) {
        cloudDeckKeys.add(computeDeckDedupeKey(deck));
      }
    }
    return localList.filter((batch) => {
      if (batch.isDefaultSample) return false;
      if (cloudIds.has(batch.id)) return false;
      return batch.decks.some((d) => !cloudDeckKeys.has(computeDeckDedupeKey(d)));
    });
  };

  // Load bundled sample JSON only when neither cloud nor local archive has uploads
  const loadBundledDefault = async () => {
    setLoadingDefault(true);
    setErrorText(null);
    try {
      const res = await fetch(DEFAULT_TOURNAMENT_JSON_URL, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        throw new Error('Could not load initial tournament JSON file.');
      }
      const raw = await res.json();
      const parsed = parseTournamentJsonPayload(raw);
      if (parsed.error || parsed.decks.length === 0) {
        throw new Error(parsed.error || 'Initial tournament JSON is empty.');
      }
      const merged = mergeTournamentBatch(null, parsed.decks, {
        fileName: DEFAULT_TOURNAMENT_FILE_NAME,
        uploadDate: getLocalTodayDateString(),
        uploadedAt: new Date().toISOString(),
        isDefaultSample: true,
      });
      // Guard: if cloud delivered real data while fetching the sample, keep cloud data
      if (cloudBatchesRef.current && cloudBatchesRef.current.length > 0) {
        setLoadingDefault(false);
        return;
      }
      setDatabase(merged.db);
      setDatePreset('all');
      setSelectedBatchId('all');
      setRegionFilter('All');
      setFormatFilter('All');
    } catch (err) {
      setErrorText(
        err instanceof Error
          ? err.message
          : 'Upload a tournament JSON file to view meta decks.',
      );
    } finally {
      setLoadingDefault(false);
    }
  };

  // Load local IndexedDB cache immediately for fast boot & migration detection
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const savedDb = await loadTournamentDatabase();
        if (savedDb && savedDb.batches.length > 0) {
          const nonSample = savedDb.batches.filter((b) => !b.isDefaultSample);
          if (mounted) {
            if (nonSample.length > 0) {
              setLocalNonSampleBatches(nonSample);
              localNonSampleRef.current = nonSample;
            }
            // Only populate database from local if cloud hasn't already delivered batches
            if (!cloudBatchesRef.current || cloudBatchesRef.current.length === 0) {
              setDatabase(savedDb);
              setLoadingDefault(false);
            } else if (nonSample.length > 0) {
              const unsynced = computeUnsyncedLocal(nonSample, cloudBatchesRef.current);
              if (unsynced.length > 0) {
                const combined: StoredTournamentDatabase = {
                  version: 2,
                  batches: sortBatchesNewestFirst([...cloudBatchesRef.current, ...unsynced]),
                };
                setDatabase(combined);
              }
            }
          }
          return;
        }
      } catch {
        // Ignore corrupt local cache
      }

      if (mounted && (!cloudBatchesRef.current || cloudBatchesRef.current.length === 0)) {
        await loadBundledDefault();
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  // Subscribe to real-time Firestore cloud archive for this signed-in user
  useEffect(() => {
    if (!userId) return;
    setCloudStatus('connecting');

    const unsubscribe = subscribeUserTournamentBatches(
      userId,
      (batches) => {
        setCloudStatus('synced');
        cloudStatusRef.current = 'synced';
        setCloudBatches(batches);
        cloudBatchesRef.current = batches;

        const unsyncedLocal = computeUnsyncedLocal(localNonSampleRef.current, batches);

        if (batches.length > 0) {
          const combinedBatches =
            unsyncedLocal.length > 0
              ? sortBatchesNewestFirst([...batches, ...unsyncedLocal])
              : batches;
          const nextDb: StoredTournamentDatabase = {
            version: 2,
            batches: combinedBatches,
          };
          setDatabase(nextDb);
          setLoadingDefault(false);
          void saveTournamentDatabase(nextDb);
        } else if (unsyncedLocal.length > 0) {
          // Keep existing local uploads visible so user can push them with 1 click
          setDatabase({
            version: 2,
            batches: sortBatchesNewestFirst(unsyncedLocal),
          });
          setLoadingDefault(false);
        }
      },
      () => {
        setCloudStatus('rules_required');
        cloudStatusRef.current = 'rules_required';
      },
      (msg) => {
        setCloudStatus('error');
        cloudStatusRef.current = 'error';
        setErrorText(msg);
      },
    );

    return () => {
      unsubscribe();
    };
  }, [userId, syncRetryNonce]);

  const unsyncedLocalBatches = useMemo(() => {
    if (cloudStatus !== 'synced' || cloudBatches === null) return [];
    return computeUnsyncedLocal(localNonSampleBatches, cloudBatches);
  }, [cloudStatus, cloudBatches, localNonSampleBatches]);

  const cloudBatchIdSet = useMemo(
    () => new Set((cloudBatches ?? []).map((b) => b.id)),
    [cloudBatches],
  );

  const persistDatabase = (nextDb: StoredTournamentDatabase) => {
    setDatabase(nextDb);
    void saveTournamentDatabase(nextDb);
  };

  const handleSyncLocalToCloud = async () => {
    if (!userId || unsyncedLocalBatches.length === 0 || syncingCloud) return;
    setSyncingCloud(true);
    setErrorText(null);
    try {
      let syncedFiles = 0;
      let syncedLists = 0;
      for (const batch of unsyncedLocalBatches) {
        await saveTournamentBatchToCloud(userId, batch);
        syncedFiles += 1;
        syncedLists += batch.decks.length;
      }
      setLocalNonSampleBatches((prev) =>
        prev.filter((b) => !unsyncedLocalBatches.some((u) => u.id === b.id)),
      );
      setUploadFeedback({
        message: `Synced ${syncedFiles} local ${syncedFiles === 1 ? 'upload' : 'uploads'} (${syncedLists} lists) to cloud — now visible on all your devices.`,
        batchId: null,
        uploadDate: null,
      });
    } catch (err) {
      if (isFirestorePermissionDenied(err)) {
        setCloudStatus('rules_required');
        cloudStatusRef.current = 'rules_required';
      } else {
        setErrorText(
          err instanceof Error
            ? `Cloud sync failed: ${err.message}`
            : 'Unable to sync local uploads to cloud.',
        );
      }
    } finally {
      setSyncingCloud(false);
    }
  };

  const handleCopyRulesSnippet = async () => {
    try {
      await navigator.clipboard.writeText(TOURNAMENT_BATCHES_RULE_SNIPPET);
      setRulesCopied(true);
      window.setTimeout(() => setRulesCopied(false), 2500);
    } catch {
      setShowRulesSnippet(true);
    }
  };

  const ingestJsonText = async (
    rawText: string,
    fileName: string,
    chosenUploadDate?: string,
  ): Promise<boolean> => {
    setErrorText(null);
    try {
      const parsedJson = JSON.parse(rawText);
      const { decks, error } = parseTournamentJsonPayload(parsedJson);
      if (error) {
        setErrorText(error);
        return false;
      }

      const targetDate = chosenUploadDate || uploadDateInput || getLocalTodayDateString();
      const merged = mergeTournamentBatch(database, decks, {
        fileName,
        uploadDate: targetDate,
        uploadedAt: new Date().toISOString(),
        isDefaultSample: false,
      });

      const totalAfter = flattenDatabaseDecks(merged.db).length;

      if (merged.addedCount === 0 || !merged.batch) {
        setUploadFeedback({
          message: `All ${merged.skippedDuplicates} lists in ${fileName} are already in your database (${totalAfter} total lists kept).`,
          batchId: null,
          uploadDate: null,
        });
        return true;
      }

      persistDatabase(merged.db);

      let syncNote = '';
      if (userId && cloudStatusRef.current !== 'rules_required') {
        setSyncingCloud(true);
        try {
          await saveTournamentBatchToCloud(userId, merged.batch);
          syncNote = ' Synced across all your devices.';
        } catch (err) {
          setLocalNonSampleBatches((prev) => [merged.batch!, ...prev]);
          if (isFirestorePermissionDenied(err)) {
            setCloudStatus('rules_required');
            cloudStatusRef.current = 'rules_required';
            syncNote = ' Saved on this device (add the 1-time Firestore rule below to sync across devices).';
          } else {
            syncNote = ' Saved locally — cloud sync will retry when online.';
          }
        } finally {
          setSyncingCloud(false);
        }
      } else {
        setLocalNonSampleBatches((prev) => [merged.batch!, ...prev]);
        if (cloudStatusRef.current === 'rules_required') {
          syncNote = ' Saved on this device (add the 1-time Firestore rule below to sync across devices).';
        }
      }

      const skippedText =
        merged.skippedDuplicates > 0
          ? ` (${merged.skippedDuplicates} duplicate${merged.skippedDuplicates === 1 ? '' : 's'} skipped)`
          : '';
      const uploadsCount = merged.db.batches.length;
      setUploadFeedback({
        message: `Added ${merged.addedCount} new lists from ${fileName}${skippedText}. Database now has ${totalAfter} lists across ${uploadsCount} ${uploadsCount === 1 ? 'upload' : 'uploads'}.${syncNote}`,
        batchId: merged.batch.id,
        uploadDate: merged.batch.uploadDate ?? targetDate,
      });
      return true;
    } catch {
      setErrorText(
        'Invalid JSON format. Please upload a valid .json file exported from GumGum (array of decklist objects).',
      );
      return false;
    }
  };

  const ingestFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setErrorText(null);

    if (files.length === 1) {
      try {
        const text = await files[0].text();
        await ingestJsonText(text, files[0].name, uploadDateInput);
      } catch {
        setErrorText('Unable to read the selected file.');
      }
      return;
    }

    // Support multiple JSON files sequentially without losing earlier uploads
    let workingDb = database;
    let totalAdded = 0;
    let totalSkipped = 0;
    let lastBatchId: string | null = null;
    const newBatches: StoredTournamentBatch[] = [];
    const targetDate = uploadDateInput || getLocalTodayDateString();

    for (const file of files) {
      try {
        const text = await file.text();
        const parsedJson = JSON.parse(text);
        const { decks, error } = parseTournamentJsonPayload(parsedJson);
        if (error) {
          setErrorText(`${file.name}: ${error}`);
          continue;
        }
        const merged = mergeTournamentBatch(workingDb, decks, {
          fileName: file.name,
          uploadDate: targetDate,
          uploadedAt: new Date().toISOString(),
          isDefaultSample: false,
        });
        workingDb = merged.db;
        totalAdded += merged.addedCount;
        totalSkipped += merged.skippedDuplicates;
        if (merged.batch) {
          lastBatchId = merged.batch.id;
          newBatches.push(merged.batch);
        }
      } catch {
        setErrorText(`Could not parse ${file.name} as valid tournament JSON.`);
      }
    }

    if (workingDb && totalAdded > 0) {
      persistDatabase(workingDb);

      let syncNote = '';
      if (userId && newBatches.length > 0 && cloudStatusRef.current !== 'rules_required') {
        setSyncingCloud(true);
        const failedBatches: StoredTournamentBatch[] = [];
        let denied = false;
        for (const b of newBatches) {
          try {
            await saveTournamentBatchToCloud(userId, b);
          } catch (err) {
            failedBatches.push(b);
            if (isFirestorePermissionDenied(err)) {
              denied = true;
              break;
            }
          }
        }
        setSyncingCloud(false);

        if (denied) {
          const remaining = newBatches.filter(
            (b) => failedBatches.some((f) => f.id === b.id) || !cloudBatchIdSet.has(b.id),
          );
          setLocalNonSampleBatches((prev) => [...remaining, ...prev]);
          setCloudStatus('rules_required');
          cloudStatusRef.current = 'rules_required';
          syncNote = ' Saved on this device (add the 1-time Firestore rule below to sync across devices).';
        } else if (failedBatches.length > 0) {
          setLocalNonSampleBatches((prev) => [...failedBatches, ...prev]);
          syncNote = ' Some files saved locally — click Sync to All Devices when online.';
        } else {
          syncNote = ' Synced across all your devices.';
        }
      } else if (newBatches.length > 0) {
        setLocalNonSampleBatches((prev) => [...newBatches, ...prev]);
      }

      const totalAfter = flattenDatabaseDecks(workingDb).length;
      setUploadFeedback({
        message: `Added ${totalAdded} new lists from ${files.length} files${totalSkipped > 0 ? ` (${totalSkipped} duplicates skipped)` : ''}. Database now has ${totalAfter} lists across ${workingDb.batches.length} uploads.${syncNote}`,
        batchId: lastBatchId,
        uploadDate: targetDate,
      });
    } else if (totalSkipped > 0) {
      setUploadFeedback({
        message: `All ${totalSkipped} lists were already in your database.`,
        batchId: null,
        uploadDate: null,
      });
    }
  };

  const handleFilesPicked = async (fileList: FileList | null | undefined) => {
    const files = fileList ? Array.from(fileList) : [];
    try {
      await ingestFiles(files);
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handlePasteSubmit = async () => {
    const trimmed = pasteText.trim();
    if (!trimmed) return;
    const ok = await ingestJsonText(
      trimmed,
      `pasted_${uploadDateInput || getLocalTodayDateString()}.json`,
      uploadDateInput,
    );
    if (ok) {
      setPasteText('');
      setPasteOpen(false);
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const files = Array.from(e.dataTransfer.files || []);
    await ingestFiles(files);
  };

  const handleChangeBatchDate = (batchId: string, nextDate: string) => {
    if (!database || !nextDate) return;
    const nextDb = updateBatchUploadDate(database, batchId, nextDate);
    persistDatabase(nextDb);
    setLocalNonSampleBatches((prev) =>
      prev.map((b) => (b.id === batchId ? { ...b, uploadDate: nextDate } : b)),
    );
    setUploadFeedback((prev) =>
      prev && prev.batchId === batchId ? { ...prev, uploadDate: nextDate } : prev,
    );

    if (
      userId &&
      cloudStatusRef.current === 'synced' &&
      cloudBatchesRef.current?.some((b) => b.id === batchId)
    ) {
      void updateTournamentBatchDateInCloud(userId, batchId, nextDate).catch((err) => {
        if (isFirestorePermissionDenied(err)) {
          setCloudStatus('rules_required');
          cloudStatusRef.current = 'rules_required';
        }
      });
    }
  };

  const handleDeleteBatch = (batchId: string) => {
    if (!database) return;
    const nextDb = removeBatchFromDatabase(database, batchId);
    if (selectedBatchId === batchId) {
      setSelectedBatchId('all');
    }
    if (uploadFeedback?.batchId === batchId) {
      setUploadFeedback(null);
    }
    setConfirmDeleteBatchId(null);
    setLocalNonSampleBatches((prev) => prev.filter((b) => b.id !== batchId));
    persistDatabase(nextDb);

    if (
      userId &&
      cloudStatusRef.current === 'synced' &&
      cloudBatchesRef.current?.some((b) => b.id === batchId)
    ) {
      void deleteTournamentBatchInCloud(userId, batchId).catch((err) => {
        if (isFirestorePermissionDenied(err)) {
          setCloudStatus('rules_required');
          cloudStatusRef.current = 'rules_required';
        }
      });
    }
  };

  const handleResetToBundled = async () => {
    setConfirmDeleteBatchId(null);
    setUploadsOpen(false);
    setUploadFeedback(null);
    setLocalNonSampleBatches([]);

    if (
      userId &&
      cloudStatusRef.current === 'synced' &&
      cloudBatchesRef.current &&
      cloudBatchesRef.current.length > 0
    ) {
      const toDelete = [...cloudBatchesRef.current];
      for (const batch of toDelete) {
        try {
          await deleteTournamentBatchInCloud(userId, batch.id);
        } catch (err) {
          if (isFirestorePermissionDenied(err)) {
            setCloudStatus('rules_required');
            cloudStatusRef.current = 'rules_required';
            break;
          }
        }
      }
      cloudBatchesRef.current = [];
      setCloudBatches([]);
    }

    await clearTournamentDatabase();
    await loadBundledDefault();
  };

  // All decks across all stored uploads
  const allBatches = database?.batches ?? [];
  const allDatabaseDecks = useMemo(
    () => flattenDatabaseDecks(database),
    [database],
  );
  const onlySampleLoaded =
    allBatches.length > 0 && allBatches.every((b) => Boolean(b.isDefaultSample));

  // Step 1: Apply top Date / Upload Batch filter
  const dateFilteredDecks = useMemo(() => {
    if (selectedBatchId !== 'all') {
      return allDatabaseDecks.filter((d) => d.uploadBatchId === selectedBatchId);
    }
    if (datePreset === 'all') {
      return allDatabaseDecks;
    }

    let fromStr = '';
    let toStr = '';
    if (datePreset === '7d') {
      fromStr = getDateDaysAgoString(6);
      toStr = getLocalTodayDateString();
    } else if (datePreset === '14d') {
      fromStr = getDateDaysAgoString(13);
      toStr = getLocalTodayDateString();
    } else if (datePreset === '30d') {
      fromStr = getDateDaysAgoString(29);
      toStr = getLocalTodayDateString();
    } else if (datePreset === 'custom') {
      fromStr = customFromDate;
      toStr = customToDate;
    }

    return allDatabaseDecks.filter((d) => {
      const dDate = d.uploadDate || '';
      if (!dDate) return true;
      if (fromStr && dDate < fromStr) return false;
      if (toStr && dDate > toStr) return false;
      return true;
    });
  }, [
    allDatabaseDecks,
    selectedBatchId,
    datePreset,
    customFromDate,
    customToDate,
  ]);

  const isDateFilterActive = selectedBatchId !== 'all' || datePreset !== 'all';

  // Distinct regions & formats in loaded database
  const availableRegions = useMemo(() => {
    const set = new Set<string>();
    for (const d of allDatabaseDecks) {
      if (d.region && d.region !== 'Unknown') set.add(d.region);
    }
    return ['All', ...Array.from(set).sort()];
  }, [allDatabaseDecks]);

  const availableFormats = useMemo(() => {
    const set = new Set<string>();
    for (const d of allDatabaseDecks) {
      if (d.formatTag) set.add(d.formatTag);
    }
    return ['All', ...Array.from(set).sort()];
  }, [allDatabaseDecks]);

  // Step 2: Filter date-scoped decks by region & format so meta share reflects the active slice
  const scopedDecks = useMemo(() => {
    return dateFilteredDecks.filter((d) => {
      if (regionFilter !== 'All' && d.region !== regionFilter) return false;
      if (formatFilter !== 'All' && d.formatTag !== formatFilter) return false;
      return true;
    });
  }, [dateFilteredDecks, regionFilter, formatFilter]);

  const computeDeckOwnership = (deck: UploadedTournamentDeck) => {
    let required = 0;
    let owned = 0;
    for (const c of deck.cards) {
      const code = normalizeCardCode(c.cardCode);
      const have = qtyMap.get(code) ?? 0;
      required += c.quantity;
      owned += Math.min(c.quantity, have);
    }
    const missing = Math.max(0, required - owned);
    const pct = required > 0 ? Math.round((owned / required) * 100) : 0;
    return { required, owned, missing, pct };
  };

  // Aggregate into Leader Archetypes with consensus & binder match
  const allGroups = useMemo(
    () => aggregateTournamentDecks(scopedDecks, metaMap),
    [scopedDecks, metaMap],
  );

  const groupsWithMatch = useMemo(() => {
    return allGroups.map((group) => {
      let bestMatchPct = 0;
      let bestOwned = 0;
      let bestRequired = 0;
      let bestDeckId: string | null = group.decks[0]?.id ?? null;

      group.decks.forEach((d) => {
        const own = computeDeckOwnership(d);
        if (own.pct > bestMatchPct || (own.pct === bestMatchPct && own.owned > bestOwned)) {
          bestMatchPct = own.pct;
          bestOwned = own.owned;
          bestRequired = own.required;
          bestDeckId = d.id;
        }
      });

      return {
        group,
        bestMatchPct,
        bestOwned,
        bestRequired,
        bestDeckId,
      };
    });
  }, [allGroups, qtyMap]);

  // Keep leader dropdown valid when date/region/format scope changes
  useEffect(() => {
    if (leaderFilter === 'All') return;
    const exists = allGroups.some((g) => g.leaderCode === leaderFilter);
    if (!exists) {
      setLeaderFilter('All');
    }
  }, [allGroups, leaderFilter]);

  // Apply leader dropdown & search filter (matches leader name, leader code, color, or ANY card code inside its lists)
  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const compactQ = q.replace(/[^a-z0-9]/g, '');

    const matched = groupsWithMatch.filter(({ group }) => {
      if (leaderFilter !== 'All' && group.leaderCode !== leaderFilter) {
        return false;
      }
      if (!q) return true;
      const leaderCodeCompact = group.leaderCode.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (
        group.leaderName.toLowerCase().includes(q) ||
        group.leaderCode.toLowerCase().includes(q) ||
        (compactQ && leaderCodeCompact.includes(compactQ)) ||
        group.colors.toLowerCase().includes(q)
      ) {
        return true;
      }
      return group.consensusCards.some((c) => {
        const codeCompact = c.cardCode.toLowerCase().replace(/[^a-z0-9]/g, '');
        return (
          c.cardCode.toLowerCase().includes(q) ||
          (compactQ && codeCompact.includes(compactQ)) ||
          c.cardName.toLowerCase().includes(q)
        );
      });
    });

    return [...matched].sort((a, b) => {
      if (sortBy === 'binderMatch') {
        return (
          b.bestMatchPct - a.bestMatchPct ||
          b.group.count - a.group.count
        );
      }
      if (sortBy === 'nameAsc') {
        return a.group.leaderName.localeCompare(b.group.leaderName);
      }
      return b.group.count - a.group.count || b.bestMatchPct - a.bestMatchPct;
    });
  }, [groupsWithMatch, leaderFilter, searchQuery, sortBy]);

  // Keep selected leader valid
  useEffect(() => {
    if (filteredGroups.length === 0) {
      setSelectedLeaderCode(null);
      setSelectedDeckId(null);
      return;
    }
    const stillExists = filteredGroups.some(
      (item) => item.group.leaderCode === selectedLeaderCode,
    );
    if (!stillExists) {
      setSelectedLeaderCode(filteredGroups[0].group.leaderCode);
      setSelectedDeckId(null);
    }
  }, [filteredGroups, selectedLeaderCode]);

  const activeItem =
    filteredGroups.find((item) => item.group.leaderCode === selectedLeaderCode) ??
    filteredGroups[0] ??
    null;
  const activeGroup: LeaderArchetypeGroup | null = activeItem?.group ?? null;

  // Consensus lookup map for active leader (to surface flex/tech differences per deck)
  const activeConsensusMap = useMemo(() => {
    const map = new Map<
      string,
      { inclusionPercent: number; avgQty: number; mostCommonQty: number }
    >();
    for (const c of activeGroup?.consensusCards ?? []) {
      map.set(normalizeCardCode(c.cardCode), {
        inclusionPercent: c.inclusionPercent,
        avgQty: c.avgQty,
        mostCommonQty: c.mostCommonQty,
      });
    }
    return map;
  }, [activeGroup]);

  // All individual decks for the active leader, enriched with binder match & distinctive tech cards
  const activeGroupDeckSummaries = useMemo(() => {
    if (!activeGroup) return [];
    const leaderCodeNorm = normalizeCardCode(activeGroup.leaderCode);

    const raw = activeGroup.decks.map((deck) => {
      const own = computeDeckOwnership(deck);

      // Identify the 2-3 most distinctive flex/tech cards that separate this build from other lists
      const flexCandidates = deck.cards
        .filter((c) => normalizeCardCode(c.cardCode) !== leaderCodeNorm)
        .map((c) => {
          const code = normalizeCardCode(c.cardCode);
          const stat = activeConsensusMap.get(code);
          const meta = metaMap.get(code);
          const name =
            c.cardName && c.cardName !== code
              ? c.cardName
              : meta?.cardName || code;
          return {
            code,
            qty: c.quantity,
            label: `${c.quantity}x ${name}`,
            inclusionPercent: stat?.inclusionPercent ?? 100,
            diffFromCommon: stat ? Math.abs(c.quantity - stat.mostCommonQty) : 0,
          };
        });

      const lowInclusionTechs = flexCandidates
        .filter((c) => c.inclusionPercent < 80)
        .sort((a, b) => a.inclusionPercent - b.inclusionPercent || b.qty - a.qty)
        .slice(0, 3);

      const distinctiveTechs =
        lowInclusionTechs.length > 0
          ? lowInclusionTechs
          : flexCandidates
              .filter((c) => c.diffFromCommon > 0)
              .sort((a, b) => b.diffFromCommon - a.diffFromCommon || a.inclusionPercent - b.inclusionPercent)
              .slice(0, 3);

      return {
        deck,
        own,
        distinctiveTechs,
      };
    });

    const maxPct = raw.reduce((best, item) => Math.max(best, item.own.pct), 0);

    const sorted = [...raw].sort((a, b) => {
      if (deckListSort === 'newest') {
        const dateCmp = (b.deck.uploadDate || '').localeCompare(a.deck.uploadDate || '');
        if (dateCmp !== 0) return dateCmp;
        return b.own.pct - a.own.pct || b.own.owned - a.own.owned;
      }
      return (
        b.own.pct - a.own.pct ||
        b.own.owned - a.own.owned ||
        (b.deck.uploadDate || '').localeCompare(a.deck.uploadDate || '')
      );
    });

    return sorted.map((item, idx) => ({
      ...item,
      displayNumber: idx + 1,
      isBestMatch: sorted.length > 1 && item.own.pct === maxPct,
    }));
  }, [activeGroup, activeConsensusMap, qtyMap, metaMap, deckListSort]);

  // Keep selectedDeckId valid within activeGroupDeckSummaries
  useEffect(() => {
    if (activeGroupDeckSummaries.length === 0) {
      setSelectedDeckId(null);
      return;
    }
    const stillExists = activeGroupDeckSummaries.some(
      (item) => item.deck.id === selectedDeckId,
    );
    if (!stillExists) {
      setSelectedDeckId(activeGroupDeckSummaries[0].deck.id);
    }
  }, [activeGroupDeckSummaries, selectedDeckId]);

  const activeDeckSummary =
    activeGroupDeckSummaries.find((item) => item.deck.id === selectedDeckId) ??
    activeGroupDeckSummaries[0] ??
    null;
  const activeDeck: UploadedTournamentDeck | null = activeDeckSummary?.deck ?? null;
  const activeDeckNumber = activeDeckSummary?.displayNumber ?? 1;

  // Expand all individual decks into the left column whenever focused on a single leader with >1 deck
  const singleLeaderExpanded = Boolean(
    activeGroup &&
      (leaderFilter !== 'All' || filteredGroups.length === 1) &&
      activeGroupDeckSummaries.length > 1,
  );

  // Closest binder build across all scoped groups for KPI strip
  const closestBuild = useMemo(() => {
    if (groupsWithMatch.length === 0) return null;
    return groupsWithMatch.reduce((best, cur) =>
      cur.bestMatchPct > best.bestMatchPct ? cur : best,
    );
  }, [groupsWithMatch]);

  const topArchetype = allGroups[0] ?? null;

  const handleSelectArchetype = (leaderCode: string, preferredDeckId: string | null = null) => {
    setSelectedLeaderCode(leaderCode);
    setSelectedDeckId(preferredDeckId);
    setCardFilter('all');
  };

  const handleSaveDeck = async (deck: UploadedTournamentDeck, group: LeaderArchetypeGroup) => {
    const key = deck.id;
    if (savingKey === key) return;
    setSavingKey(key);
    try {
      const metaDeck = toTournamentMetaDeck(deck, group, metaMap);
      await onSaveMetaDeck({
        deckName: metaDeck.deckName,
        leaderCode: metaDeck.leaderCode,
        leaderName: metaDeck.leaderName,
        colors: metaDeck.colors,
        tier: metaDeck.tier,
        tournament: metaDeck.tournament,
        placement: metaDeck.placement,
        formatTag: metaDeck.formatTag,
        winRatePercent: metaDeck.winRatePercent,
        metaSharePercent: metaDeck.metaSharePercent,
        strategy: metaDeck.strategy,
        cards: metaDeck.cards,
      });
      setSavedKeys((prev) => ({ ...prev, [key]: true }));
    } finally {
      setSavingKey(null);
    }
  };

  const handleCopyDeckString = async (deck: UploadedTournamentDeck) => {
    const text = deck.cards.map((c) => `${c.quantity}x${c.cardCode}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(deck.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === deck.id ? null : prev)), 2000);
    } catch {
      // Clipboard blocked in iframe fallback ignored
    }
  };

  const activeDeckCards = useMemo(() => {
    if (!activeDeck || !activeGroup) return [];
    return activeDeck.cards
      .map((entry) => {
        const code = normalizeCardCode(entry.cardCode);
        const ownedQty = qtyMap.get(code) ?? 0;
        const missing = Math.max(0, entry.quantity - ownedQty);
        const meta = metaMap.get(code);
        const displayName =
          entry.cardName && entry.cardName !== code
            ? entry.cardName
            : meta?.cardName || code;
        const img = meta?.imageUrl ?? getOptcgFallbackImageUrl(code);
        const inclusionPercent = activeConsensusMap.get(code)?.inclusionPercent ?? 100;
        return {
          code,
          cardName: displayName,
          quantity: entry.quantity,
          ownedQty,
          missing,
          imageUrl: img,
          color: meta?.color || activeGroup.colors,
          cardType: meta?.cardType || (code === activeGroup.leaderCode ? 'Leader' : undefined),
          isLeader: code === activeGroup.leaderCode,
          inclusionPercent,
        };
      })
      .filter((row) => {
        if (cardFilter === 'missing') return row.missing > 0;
        if (cardFilter === 'owned') return row.missing === 0;
        return true;
      });
  }, [activeDeck, activeGroup, activeConsensusMap, qtyMap, metaMap, cardFilter]);

  const activeDeckStats = useMemo(() => {
    if (!activeDeck) return { required: 0, owned: 0, missing: 0, pct: 0, missingDistinct: 0 };
    const base = computeDeckOwnership(activeDeck);
    const missingDistinct = activeDeck.cards.filter((c) => {
      const have = qtyMap.get(normalizeCardCode(c.cardCode)) ?? 0;
      return have < c.quantity;
    }).length;
    return { ...base, missingDistinct };
  }, [activeDeck, qtyMap]);

  return (
    <div
      className="space-y-5 relative"
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={handleDrop}
    >
      {/* Hidden native file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        multiple
        className="hidden"
        onChange={(e) => handleFilesPicked(e.target.files)}
      />

      {/* Drag-and-drop overlay */}
      {dragActive && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-6"
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
        >
          <div className="max-w-md w-full rounded-3xl border-2 border-dashed border-white/70 bg-slate-900/90 p-10 text-center text-white space-y-3">
            <Upload className="w-10 h-10 mx-auto text-[#C81E2B]" />
            <div className="font-display text-xl font-bold">Drop Tournament JSON Files</div>
            <p className="text-xs text-slate-300">
              Release to append new GumGum tournament decklists to your database (previous uploads are kept and duplicates are skipped).
            </p>
          </div>
        </div>
      )}

      {/* Header + Upload CTA */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Tournament Meta
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {allDatabaseDecks.length > 0 ? (
              <>
                <span className="inline-flex items-center gap-1 font-mono text-slate-700 dark:text-slate-300">
                  <Database className="w-3.5 h-3.5 text-[#C81E2B]" />
                  {allBatches.length} {allBatches.length === 1 ? 'upload' : 'uploads'}
                </span>
                <span>·</span>
                <span className="font-mono tabular-nums">
                  {allDatabaseDecks.length} total lists
                  {isDateFilterActive ? ` (${dateFilteredDecks.length} in range)` : ''}
                </span>
                {allBatches[0]?.uploadDate && (
                  <>
                    <span>·</span>
                    <span>Latest {formatDisplayDate(allBatches[0].uploadDate)}</span>
                  </>
                )}
              </>
            ) : (
              <span>Upload GumGum tournament JSON exports to grow your meta database over time.</span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs sm:text-sm font-semibold flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            <span>Upload JSON</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setPasteOpen((v) => !v);
              setUploadsOpen(false);
            }}
            className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-semibold whitespace-nowrap"
          >
            {pasteOpen ? 'Close Paste' : 'Paste JSON'}
          </button>

          <button
            type="button"
            onClick={() => {
              setUploadsOpen((v) => !v);
              setPasteOpen(false);
            }}
            className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              uploadsOpen
                ? 'border-[#C81E2B] bg-rose-50/70 dark:bg-rose-950/30 text-[#C81E2B] dark:text-rose-300'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <FileJson className="w-4 h-4" />
            <span>Uploads ({allBatches.length})</span>
          </button>
        </div>
      </div>

      {/* Collapsible Uploads History & Upload Date Drawer */}
      {uploadsOpen && (
        <section className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Uploaded JSON Archive ({allBatches.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                New uploads append automatically and skip duplicate decklists. Edit any file&apos;s upload date below or choose a custom date before uploading.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#C81E2B]" />
                <span className="font-medium whitespace-nowrap">Next upload date:</span>
                <input
                  type="date"
                  value={uploadDateInput}
                  onChange={(e) => setUploadDateInput(e.target.value)}
                  className="bg-transparent font-mono text-xs text-slate-900 dark:text-white focus:outline-none"
                />
              </label>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[36px] px-3 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Add File</span>
              </button>
              <button
                type="button"
                onClick={() => setUploadsOpen(false)}
                aria-label="Close uploads archive"
                className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {allBatches.length === 0 ? (
            <div className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
              No uploaded JSON files yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-72 overflow-y-auto">
              {allBatches.map((batch) => {
                const isSelectedBatch = selectedBatchId === batch.id;
                const confirmingDelete = confirmDeleteBatchId === batch.id;
                return (
                  <div
                    key={batch.id}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {batch.fileName}
                        </span>
                        {batch.isDefaultSample ? (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                            Sample
                          </span>
                        ) : (
                          cloudStatus !== 'connecting' &&
                          !cloudBatchIdSet.has(batch.id) && (
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/70">
                              Local only
                            </span>
                          )
                        )}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                        +{batch.decks.length} {batch.decks.length === 1 ? 'list' : 'lists'}
                        {batch.skippedDuplicates > 0
                          ? ` · ${batch.skippedDuplicates} duplicates skipped`
                          : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200">
                        <Calendar className="w-3 h-3 text-slate-400" />
                        <input
                          type="date"
                          aria-label={`Upload date for ${batch.fileName}`}
                          value={batch.uploadDate}
                          onChange={(e) => handleChangeBatchDate(batch.id, e.target.value)}
                          className="bg-transparent font-mono text-xs text-slate-900 dark:text-white focus:outline-none"
                        />
                      </label>

                      <button
                        type="button"
                        onClick={() => {
                          if (isSelectedBatch) {
                            setSelectedBatchId('all');
                          } else {
                            setSelectedBatchId(batch.id);
                            setDatePreset('all');
                          }
                        }}
                        className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold border transition-colors ${
                          isSelectedBatch
                            ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {isSelectedBatch ? 'Showing' : 'Filter'}
                      </button>

                      {confirmingDelete ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDeleteBatch(batch.id)}
                            className="min-h-[34px] px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                          >
                            Remove
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteBatchId(null)}
                            className="min-h-[34px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-500"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteBatchId(batch.id)}
                          aria-label={`Remove ${batch.fileName}`}
                          className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-400 hover:text-rose-600 hover:border-rose-300 dark:hover:border-rose-800"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {!onlySampleLoaded && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={handleResetToBundled}
                className="text-xs font-medium text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset archive to bundled sample</span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* Collapsible Paste JSON drawer */}
      {pasteOpen && (
        <section className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Paste Tournament JSON (Appends to Database)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Paste a JSON array of decklists (e.g. GumGum export). Previous uploads are kept and duplicate decklists are skipped automatically.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#C81E2B]" />
                <span className="font-medium">Upload date:</span>
                <input
                  type="date"
                  value={uploadDateInput}
                  onChange={(e) => setUploadDateInput(e.target.value)}
                  className="bg-transparent font-mono text-xs text-slate-900 dark:text-white focus:outline-none"
                />
              </label>
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                aria-label="Close paste JSON panel"
                className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <textarea
            rows={5}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder='[{"url": "https://gumgum.gg/...", "title": "OP18 GP Franky Decklist", "cards": [{"code": "OP18-021", "qty": 1}, ...]}]'
            className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setPasteText('');
                setPasteOpen(false);
              }}
              className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!pasteText.trim()}
              onClick={handlePasteSubmit}
              className="min-h-[40px] px-4 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs font-semibold disabled:opacity-50"
            >
              Add Pasted JSON
            </button>
          </div>
        </section>
      )}

      {/* Cross-device sync prompt for existing local-only uploads */}
      {cloudStatus === 'synced' && unsyncedLocalBatches.length > 0 && (
        <div className="rounded-2xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/90 dark:bg-sky-950/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs sm:text-sm text-sky-900 dark:text-sky-200">
            <CloudUpload className="w-4 h-4 shrink-0 mt-0.5 text-sky-600 dark:text-sky-400" />
            <span>
              You have{' '}
              <strong className="font-semibold">
                {unsyncedLocalBatches.length}{' '}
                {unsyncedLocalBatches.length === 1 ? 'local upload' : 'local uploads'}
              </strong>{' '}
              (
              {unsyncedLocalBatches.reduce((sum, b) => sum + b.decks.length, 0)} lists) on
              this device that haven&apos;t been synced to your cloud account yet.
            </span>
          </div>
          <button
            type="button"
            disabled={syncingCloud}
            onClick={handleSyncLocalToCloud}
            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-60 transition-colors"
          >
            {syncingCloud ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CloudUpload className="w-3.5 h-3.5" />
            )}
            <span>{syncingCloud ? 'Syncing...' : 'Sync to All Devices'}</span>
          </button>
        </div>
      )}

      {/* One-time Firestore rule notice if existing Android DB rules block tournament_batches */}
      {cloudStatus === 'rules_required' && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/90 dark:bg-amber-950/30 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs sm:text-sm text-amber-950 dark:text-amber-100">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <div className="space-y-1">
                <div className="font-semibold">
                  Enable cross-device sync for Tournament Uploads (1-time Firestore rule)
                </div>
                <p className="text-xs text-amber-800 dark:text-amber-200/90">
                  Uploads currently save on this device only because your existing Android
                  Firestore rules don&apos;t include the{' '}
                  <code className="font-mono font-semibold">tournament_batches</code>{' '}
                  subcollection yet. Paste this rule inside{' '}
                  <code className="font-mono">match /users/&#123;userId&#125;</code> without
                  changing your existing <code className="font-mono">cards</code> or{' '}
                  <code className="font-mono">saved_decks</code> rules.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyRulesSnippet}
                className="min-h-[36px] px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                {rulesCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{rulesCopied ? 'Rule Copied' : 'Copy Rule'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowRulesSnippet((v) => !v)}
                className="min-h-[36px] px-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-white/80 dark:bg-slate-900/70 text-amber-900 dark:text-amber-100 text-xs font-semibold hover:bg-white dark:hover:bg-slate-900 transition-colors"
              >
                {showRulesSnippet ? 'Hide Rule' : 'Show Rule'}
              </button>
              <a
                href={FIREBASE_CONSOLE_RULES_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[36px] px-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-white/80 dark:bg-slate-900/70 text-amber-900 dark:text-amber-100 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-white dark:hover:bg-slate-900 transition-colors"
              >
                <span>Open Firebase Rules</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <button
                type="button"
                onClick={() => setSyncRetryNonce((n) => n + 1)}
                className="min-h-[36px] px-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-white/80 dark:bg-slate-900/70 text-amber-900 dark:text-amber-100 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-white dark:hover:bg-slate-900 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry Sync</span>
              </button>
            </div>
          </div>

          {showRulesSnippet && (
            <pre className="p-3 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto leading-relaxed border border-slate-800">
              {TOURNAMENT_BATCHES_RULE_SNIPPET}
            </pre>
          )}
        </div>
      )}

      {/* Feedback banners */}
      {uploadFeedback && (
        <div
          role="status"
          className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-4 py-3 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-3"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{uploadFeedback.message}</span>
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {uploadFeedback.batchId && uploadFeedback.uploadDate && (
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-emerald-300 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-100">
                <Calendar className="w-3.5 h-3.5" />
                <span className="font-medium">Uploaded:</span>
                <input
                  type="date"
                  value={uploadFeedback.uploadDate}
                  onChange={(e) =>
                    handleChangeBatchDate(uploadFeedback.batchId!, e.target.value)
                  }
                  className="bg-transparent font-mono text-xs focus:outline-none"
                />
              </label>
            )}
            <button
              type="button"
              onClick={() => setUploadFeedback(null)}
              aria-label="Dismiss"
              className="text-emerald-700 dark:text-emerald-300 hover:opacity-75 p-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {errorText && (
        <div
          role="alert"
          className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-4 py-3 text-xs sm:text-sm text-rose-800 dark:text-rose-200 flex items-center justify-between gap-3"
        >
          <span>{errorText}</span>
          <button
            type="button"
            onClick={() => setErrorText(null)}
            aria-label="Dismiss error"
            className="text-rose-700 dark:text-rose-300 hover:opacity-75"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {loadingDefault ? (
        <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-3">
          <Loader2 className="w-6 h-6 text-[#C81E2B] animate-spin mx-auto" />
          <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
            Loading tournament decklists...
          </div>
        </div>
      ) : allDatabaseDecks.length === 0 ? (
        <div className="bg-white dark:bg-[#131A29] border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-10 text-center space-y-4">
          <Trophy className="w-8 h-8 text-slate-400 mx-auto" />
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              No Tournament JSON Loaded
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Upload your GumGum tournament exports (.json) to build a growing meta database, track leader share by date, and check live binder match.
            </p>
          </div>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-sm font-semibold inline-flex items-center gap-2"
          >
            <Upload className="w-4 h-4" />
            <span>Choose JSON File</span>
          </button>
        </div>
      ) : (
        <>
          {/* Top Upload Date & Batch Filter Bar */}
          <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl px-3.5 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 pr-1">
                <Calendar className="w-3.5 h-3.5 text-[#C81E2B]" />
                <span>Upload Date:</span>
              </span>

              <div className="inline-flex flex-wrap rounded-xl bg-slate-100 dark:bg-slate-900 p-1">
                {(
                  [
                    ['all', 'All Time'],
                    ['7d', 'Last 7d'],
                    ['14d', 'Last 14d'],
                    ['30d', 'Last 30d'],
                    ['custom', 'Custom'],
                  ] as const
                ).map(([key, label]) => {
                  const active = selectedBatchId === 'all' && datePreset === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setSelectedBatchId('all');
                        setDatePreset(key);
                      }}
                      className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-white dark:bg-[#131A29] text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {selectedBatchId === 'all' && datePreset === 'custom' && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <input
                    type="date"
                    aria-label="Filter from upload date"
                    value={customFromDate}
                    onChange={(e) => setCustomFromDate(e.target.value)}
                    className="min-h-[34px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-white"
                  />
                  <span className="text-slate-400">to</span>
                  <input
                    type="date"
                    aria-label="Filter to upload date"
                    value={customToDate}
                    onChange={(e) => setCustomToDate(e.target.value)}
                    className="min-h-[34px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-white"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by uploaded file"
                value={selectedBatchId}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedBatchId(val);
                  if (val !== 'all') {
                    setDatePreset('all');
                  }
                }}
                className="min-h-[36px] max-w-full sm:max-w-[280px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 truncate"
              >
                <option value="all">
                  All Uploads ({allBatches.length} {allBatches.length === 1 ? 'file' : 'files'} · {allDatabaseDecks.length} lists)
                </option>
                {allBatches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {formatDisplayDate(b.uploadDate)} · {b.fileName} ({b.decks.length})
                  </option>
                ))}
              </select>

              {isDateFilterActive && (
                <button
                  type="button"
                  onClick={() => {
                    setDatePreset('all');
                    setSelectedBatchId('all');
                  }}
                  className="min-h-[36px] px-2.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 text-xs font-semibold text-[#C81E2B] dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/60 whitespace-nowrap"
                >
                  Clear Date
                </button>
              )}
            </div>
          </div>

          {/* Compact 4-metric KPI strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Tournament Lists
              </div>
              <div className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                {scopedDecks.length}
              </div>
              {isDateFilterActive && (
                <div className="text-[11px] font-mono tabular-nums text-slate-400">
                  of {allDatabaseDecks.length} total
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Distinct Leaders
              </div>
              <div className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-0.5">
                {allGroups.length}
              </div>
            </div>

            <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                #1 Meta Leader
              </div>
              <div className="text-sm sm:text-base font-bold text-slate-900 dark:text-white mt-1 truncate">
                {topArchetype ? topArchetype.leaderName : '—'}
              </div>
              {topArchetype && (
                <div className="text-[11px] font-mono tabular-nums text-[#C81E2B]">
                  {topArchetype.metaSharePercent.toFixed(1)}% · {topArchetype.count} lists
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                if (closestBuild) {
                  setLeaderFilter('All');
                  handleSelectArchetype(
                    closestBuild.group.leaderCode,
                    closestBuild.bestDeckId,
                  );
                }
              }}
              className="text-left bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 hover:border-emerald-400 dark:hover:border-emerald-700 rounded-2xl p-3.5 sm:p-4 transition-colors"
            >
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Closest Binder Build
              </div>
              <div className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                {closestBuild ? `${closestBuild.bestMatchPct}%` : '—'}
              </div>
              {closestBuild && (
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {closestBuild.group.leaderName} ({closestBuild.bestOwned}/{closestBuild.bestRequired})
                </div>
              )}
            </button>
          </div>

          {/* Search, Region/Format & Sort controls */}
          <div className="flex flex-col md:flex-row gap-2.5 items-stretch md:items-center justify-between">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by leader, color, or card code in list (e.g. Franky, OP18-031)..."
                className="w-full min-h-[44px] pl-10 pr-9 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear filter"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {allGroups.length > 0 && (
                <select
                  aria-label="Filter by leader"
                  value={leaderFilter}
                  onChange={(e) => {
                    const val = e.target.value;
                    setLeaderFilter(val);
                    if (val !== 'All') {
                      handleSelectArchetype(val, null);
                    }
                  }}
                  className="min-h-[42px] max-w-full sm:max-w-[260px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-xs font-medium text-slate-700 dark:text-slate-200 truncate"
                >
                  <option value="All">All Leaders ({allGroups.length})</option>
                  {allGroups.map((group) => (
                    <option key={group.leaderCode} value={group.leaderCode}>
                      {group.leaderName} · {group.leaderCode} ({group.count} · {group.metaSharePercent.toFixed(1)}%)
                    </option>
                  ))}
                </select>
              )}

              {availableRegions.length > 2 && (
                <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-900 p-1">
                  {availableRegions.map((reg) => (
                    <button
                      key={reg}
                      type="button"
                      onClick={() => setRegionFilter(reg)}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                        regionFilter === reg
                          ? 'bg-white dark:bg-[#131A29] text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {reg}
                    </button>
                  ))}
                </div>
              )}

              {availableFormats.length > 2 && (
                <select
                  aria-label="Filter by format"
                  value={formatFilter}
                  onChange={(e) => setFormatFilter(e.target.value)}
                  className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {availableFormats.map((fmt) => (
                    <option key={fmt} value={fmt}>
                      {fmt === 'All' ? 'All Formats' : fmt}
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="Sort archetypes"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as ArchetypeSortKey)}
                className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <option value="metaShare">Sort: Meta Share</option>
                <option value="binderMatch">Sort: Best Binder Match</option>
                <option value="nameAsc">Sort: Leader A–Z</option>
              </select>
            </div>
          </div>

          {/* 2-Column Master-Detail Layout */}
          {filteredGroups.length === 0 ? (
            <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3">
              <div className="text-sm text-slate-500 dark:text-slate-400">
                {searchQuery
                  ? `No tournament decks match "${searchQuery}" in the selected filters.`
                  : 'No tournament lists match the selected upload date, leader, or region filters.'}
              </div>
              {(isDateFilterActive ||
                leaderFilter !== 'All' ||
                regionFilter !== 'All' ||
                formatFilter !== 'All' ||
                searchQuery) && (
                <button
                  type="button"
                  onClick={() => {
                    setDatePreset('all');
                    setSelectedBatchId('all');
                    setLeaderFilter('All');
                    setRegionFilter('All');
                    setFormatFilter('All');
                    setSearchQuery('');
                  }}
                  className="min-h-[38px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Reset All Filters
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left Column: Either Individual Decks for Focused Leader OR Leader Archetypes Leaderboard */}
              <div className="lg:col-span-5 space-y-2.5">
                {singleLeaderExpanded && activeGroup ? (
                  <>
                    {/* Focused Leader Summary Header */}
                    <div className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        {leaderFilter !== 'All' ? (
                          <button
                            type="button"
                            onClick={() => setLeaderFilter('All')}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#C81E2B] dark:hover:text-rose-400"
                          >
                            <ArrowLeft className="w-3.5 h-3.5" />
                            <span>All Leaders ({allGroups.length})</span>
                          </button>
                        ) : (
                          <span className="text-xs font-mono font-semibold text-slate-500 dark:text-slate-400">
                            Tier {activeGroup.tier} · {activeGroup.metaSharePercent.toFixed(1)}% meta
                          </span>
                        )}

                        <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-900 p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setDeckListSort('binderMatch')}
                            className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                              deckListSort === 'binderMatch'
                                ? 'bg-white dark:bg-[#131A29] text-slate-900 dark:text-white shadow-xs'
                                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            Best Match
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeckListSort('newest')}
                            className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                              deckListSort === 'newest'
                                ? 'bg-white dark:bg-[#131A29] text-slate-900 dark:text-white shadow-xs'
                                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            Newest
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="w-11 shrink-0">
                          <CardArtwork
                            imageUrl={
                              metaMap.get(activeGroup.leaderCode)?.imageUrl ??
                              getOptcgFallbackImageUrl(activeGroup.leaderCode)
                            }
                            cardCode={activeGroup.leaderCode}
                            cardName={activeGroup.leaderName}
                            color={activeGroup.colors}
                            rarity="L"
                            className="rounded-lg"
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                            {activeGroup.leaderName}
                          </div>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            {activeGroup.leaderCode} · {activeGroupDeckSummaries.length} decks to compare
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Every Individual Deck for this Leader */}
                    <div className="space-y-2">
                      {activeGroupDeckSummaries.map(
                        ({ deck, own, distinctiveTechs, displayNumber, isBestMatch }) => {
                          const isSelectedDeck = activeDeck?.id === deck.id;
                          return (
                            <button
                              key={deck.id}
                              type="button"
                              onClick={() => {
                                setSelectedDeckId(deck.id);
                                setDetailTab('lists');
                                setCardFilter('all');
                              }}
                              className={`w-full text-left p-3.5 rounded-2xl border transition-colors space-y-2 ${
                                isSelectedDeck
                                  ? 'bg-white dark:bg-[#131A29] border-[#C81E2B] ring-1 ring-[#C81E2B]/25'
                                  : 'bg-white dark:bg-[#131A29] border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                                    Deck #{displayNumber}
                                  </span>
                                  <span className="text-slate-400">·</span>
                                  <span className="font-mono text-slate-600 dark:text-slate-300">
                                    {deck.region} · {deck.formatTag}
                                  </span>
                                  {isBestMatch && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 text-[10px] font-semibold whitespace-nowrap">
                                      Best Match
                                    </span>
                                  )}
                                </div>
                                {deck.uploadDate && (
                                  <span className="font-mono text-[11px] text-slate-400 shrink-0">
                                    {formatDisplayDate(deck.uploadDate)}
                                  </span>
                                )}
                              </div>

                              <div className="space-y-1">
                                <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${
                                      own.pct === 100
                                        ? 'bg-emerald-600'
                                        : own.pct >= 75
                                          ? 'bg-emerald-500'
                                          : 'bg-[#C81E2B]'
                                    }`}
                                    style={{ width: `${own.pct}%` }}
                                  />
                                </div>
                                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                  <span>
                                    Own {own.owned}/{own.required}
                                    {own.missing > 0 ? ` · Need ${own.missing}` : ' · Complete'}
                                  </span>
                                  <span
                                    className={
                                      own.pct >= 80
                                        ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                        : 'font-semibold text-slate-700 dark:text-slate-200'
                                    }
                                  >
                                    {own.pct}%
                                  </span>
                                </div>
                              </div>

                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {distinctiveTechs.length > 0 ? (
                                  <>
                                    <span className="font-semibold text-slate-600 dark:text-slate-300">
                                      Techs:{' '}
                                    </span>
                                    <span>
                                      {distinctiveTechs.map((t) => t.label).join(', ')}
                                    </span>
                                  </>
                                ) : (
                                  <span>Standard core build</span>
                                )}
                              </div>
                            </button>
                          );
                        },
                      )}
                    </div>
                  </>
                ) : (
                  filteredGroups.map(({ group, bestMatchPct, bestOwned, bestRequired }) => {
                    const isSelected = activeGroup?.leaderCode === group.leaderCode;
                    const leaderImg =
                      metaMap.get(group.leaderCode)?.imageUrl ??
                      getOptcgFallbackImageUrl(group.leaderCode);

                    return (
                      <div
                        key={group.leaderCode}
                        className={`rounded-2xl border transition-colors overflow-hidden ${
                          isSelected
                            ? 'bg-white dark:bg-[#131A29] border-[#C81E2B] ring-1 ring-[#C81E2B]/25'
                            : 'bg-white dark:bg-[#131A29] border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectArchetype(group.leaderCode, null)}
                          className="w-full text-left flex gap-3.5 p-3.5"
                        >
                          <div className="w-14 shrink-0">
                            <CardArtwork
                              imageUrl={leaderImg}
                              cardCode={group.leaderCode}
                              cardName={group.leaderName}
                              color={group.colors}
                              rarity="L"
                              className="rounded-lg"
                            />
                          </div>

                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                                Tier {group.tier} · {group.formatTags[0] || 'OPTCG'}
                              </span>
                              <span className="font-mono tabular-nums font-semibold text-[#C81E2B]">
                                {group.metaSharePercent.toFixed(1)}% ({group.count})
                              </span>
                            </div>

                            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white truncate">
                              {group.leaderName}
                            </h3>

                            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                              {group.leaderCode} · {group.colors}
                            </div>

                            <div className="pt-1 space-y-1">
                              <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    bestMatchPct === 100
                                      ? 'bg-emerald-600'
                                      : bestMatchPct >= 75
                                        ? 'bg-emerald-500'
                                        : 'bg-[#C81E2B]'
                                  }`}
                                  style={{ width: `${bestMatchPct}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                <span>
                                  Best binder match: {bestOwned}/{bestRequired}
                                </span>
                                <span
                                  className={
                                    bestMatchPct >= 80
                                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                      : ''
                                  }
                                >
                                  {bestMatchPct}%
                                </span>
                              </div>
                            </div>
                          </div>
                        </button>

                        {isSelected && group.count > 1 && (
                          <div className="px-3.5 pb-3 pt-0">
                            <button
                              type="button"
                              onClick={() => {
                                setLeaderFilter(group.leaderCode);
                                handleSelectArchetype(group.leaderCode, selectedDeckId);
                              }}
                              className="w-full min-h-[34px] px-3 rounded-xl bg-rose-50/80 dark:bg-rose-950/30 hover:bg-rose-100/80 dark:hover:bg-rose-950/50 text-[#C81E2B] dark:text-rose-300 text-xs font-semibold flex items-center justify-between transition-colors"
                            >
                              <span>Compare all {group.count} {group.leaderName} decks</span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Right Column: Active Archetype & Decklist Breakdown */}
              {activeGroup && activeDeck && (
                <section className="lg:col-span-7 bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                  {/* Top Archetype Header */}
                  <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewCard({
                              cardCode: activeGroup.leaderCode,
                              cardName: activeGroup.leaderName,
                              imageUrl:
                                metaMap.get(activeGroup.leaderCode)?.imageUrl ??
                                getOptcgFallbackImageUrl(activeGroup.leaderCode),
                              color: activeGroup.colors,
                              subtitle: `Leader · ${activeGroup.colors}`,
                            })
                          }
                          className="w-16 sm:w-[72px] shrink-0 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#C81E2B]"
                          aria-label={`Zoom ${activeGroup.leaderName}`}
                        >
                          <CardArtwork
                            imageUrl={
                              metaMap.get(activeGroup.leaderCode)?.imageUrl ??
                              getOptcgFallbackImageUrl(activeGroup.leaderCode)
                            }
                            cardCode={activeGroup.leaderCode}
                            cardName={activeGroup.leaderName}
                            color={activeGroup.colors}
                            rarity="L"
                          />
                        </button>

                        <div className="min-w-0 space-y-1">
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            Tier {activeGroup.tier} · {activeGroup.metaSharePercent.toFixed(1)}% meta ·{' '}
                            {activeGroup.count} {activeGroup.count === 1 ? 'list' : 'lists'}
                          </div>
                          <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white leading-tight">
                            {activeGroup.leaderName}
                          </h2>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            {activeGroup.leaderCode} · {activeGroup.colors} ·{' '}
                            {activeGroup.regions.join(' / ')}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Action buttons */}
                    <div className="flex flex-wrap items-center gap-2">
                      {(() => {
                        const alreadySaved = Boolean(savedKeys[activeDeck.id]);
                        const isSaving = savingKey === activeDeck.id;
                        return (
                          <button
                            type="button"
                            disabled={isSaving || alreadySaved}
                            onClick={() => handleSaveDeck(activeDeck, activeGroup)}
                            className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                              alreadySaved
                                ? 'bg-emerald-600 text-white'
                                : 'bg-[#C81E2B] hover:bg-[#A81622] text-white'
                            }`}
                          >
                            {alreadySaved ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <BookmarkPlus className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {isSaving
                                ? 'Saving...'
                                : alreadySaved
                                  ? 'Saved to My Decks'
                                  : `Save Deck #${activeDeckNumber} to My Decks`}
                            </span>
                          </button>
                        );
                      })()}

                      <button
                        type="button"
                        onClick={() =>
                          onCoachMetaDeck(
                            toTournamentMetaDeck(activeDeck, activeGroup, metaMap),
                          )
                        }
                        className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <MessageSquareText className="w-3.5 h-3.5" />
                        <span>Ask Coach</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleCopyDeckString(activeDeck)}
                        className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap"
                      >
                        {copiedId === activeDeck.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedId === activeDeck.id ? 'Copied' : 'Copy List'}</span>
                      </button>

                      {activeDeck.url && (
                        <a
                          href={activeDeck.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#C81E2B] dark:hover:text-rose-400 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>GumGum</span>
                        </a>
                      )}
                    </div>

                    {/* Segmented Switch: Exact Lists vs Core & Techs Consensus */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                      <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-900 p-1">
                        <button
                          type="button"
                          onClick={() => setDetailTab('lists')}
                          className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                            detailTab === 'lists'
                              ? 'bg-white dark:bg-[#131A29] text-slate-900 dark:text-white shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          <Layers className="w-3.5 h-3.5" />
                          <span>Decklists ({activeGroup.count})</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDetailTab('consensus')}
                          className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                            detailTab === 'consensus'
                              ? 'bg-white dark:bg-[#131A29] text-slate-900 dark:text-white shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          <BarChart3 className="w-3.5 h-3.5" />
                          <span>Core &amp; Techs</span>
                        </button>
                      </div>

                      {detailTab === 'lists' && (
                        <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-900 p-1 text-xs">
                          {(
                            [
                              ['all', `All (${activeDeck.cards.length})`],
                              ['missing', `Missing (${activeDeckStats.missingDistinct})`],
                              [
                                'owned',
                                `Owned (${activeDeck.cards.length - activeDeckStats.missingDistinct})`,
                              ],
                            ] as const
                          ).map(([key, label]) => (
                            <button
                              key={key}
                              type="button"
                              onClick={() => setCardFilter(key)}
                              className={`min-h-[32px] px-2.5 rounded-lg font-medium transition-colors ${
                                cardFilter === key
                                  ? 'bg-white dark:bg-[#131A29] text-slate-900 dark:text-white shadow-xs'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Multi-Deck Wrapping Comparison Grid (when browsing All Leaders) */}
                    {detailTab === 'lists' &&
                      activeGroupDeckSummaries.length > 1 &&
                      !singleLeaderExpanded && (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              All {activeGroupDeckSummaries.length} Decks for {activeGroup.leaderName}
                            </span>
                            <div className="flex items-center gap-2">
                              <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-900 p-0.5 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => setDeckListSort('binderMatch')}
                                  className={`px-2 py-0.5 rounded-md font-semibold transition-colors ${
                                    deckListSort === 'binderMatch'
                                      ? 'bg-white dark:bg-[#131A29] text-slate-900 dark:text-white shadow-xs'
                                      : 'text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  Best Match
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeckListSort('newest')}
                                  className={`px-2 py-0.5 rounded-md font-semibold transition-colors ${
                                    deckListSort === 'newest'
                                      ? 'bg-white dark:bg-[#131A29] text-slate-900 dark:text-white shadow-xs'
                                      : 'text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  Newest
                                </button>
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-0.5">
                            {activeGroupDeckSummaries.map(
                              ({ deck, own, distinctiveTechs, displayNumber, isBestMatch }) => {
                                const active = deck.id === activeDeck.id;
                                return (
                                  <button
                                    key={deck.id}
                                    type="button"
                                    onClick={() => {
                                      setSelectedDeckId(deck.id);
                                      setCardFilter('all');
                                    }}
                                    className={`text-left p-2.5 rounded-xl border transition-colors space-y-1 ${
                                      active
                                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                                        : 'bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
                                      <span className="font-semibold truncate">
                                        #{displayNumber} · {deck.region}
                                        {deck.uploadDate ? ` · ${deck.uploadDate.slice(5)}` : ''}
                                      </span>
                                      <span
                                        className={`font-semibold shrink-0 ${
                                          active
                                            ? 'text-emerald-300 dark:text-emerald-700'
                                            : isBestMatch || own.pct >= 80
                                              ? 'text-emerald-700 dark:text-emerald-400'
                                              : ''
                                        }`}
                                      >
                                        {own.pct}% ({own.owned}/{own.required})
                                      </span>
                                    </div>
                                    <div
                                      className={`text-[11px] truncate ${
                                        active
                                          ? 'text-slate-300 dark:text-slate-600'
                                          : 'text-slate-500 dark:text-slate-400'
                                      }`}
                                    >
                                      {distinctiveTechs.length > 0
                                        ? `Techs: ${distinctiveTechs.map((t) => t.label).join(', ')}`
                                        : 'Standard core build'}
                                    </div>
                                  </button>
                                );
                              },
                            )}
                          </div>
                        </div>
                      )}
                  </div>

                  {/* Detail Body: Either Exact Decklist OR Core & Techs Consensus */}
                  {detailTab === 'lists' ? (
                    <>
                      <div className="px-4 sm:px-5 py-2.5 bg-slate-50/70 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">
                            Deck #{activeDeckNumber} of {activeGroupDeckSummaries.length} · {activeDeck.region} · {activeDeck.formatTag}
                          </span>
                          {activeDeck.uploadDate && (
                            <span className="text-slate-500 dark:text-slate-400">
                              · Uploaded {formatDisplayDate(activeDeck.uploadDate)}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="font-mono tabular-nums">
                            Binder: {activeDeckStats.owned}/{activeDeckStats.required} ({activeDeckStats.pct}%)
                            {activeDeckStats.missing > 0 ? ` · Need ${activeDeckStats.missing}` : ' · Complete'}
                          </span>
                          {activeGroupDeckSummaries.length > 1 && (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                aria-label="Previous deck"
                                onClick={() => {
                                  const idx = activeDeckNumber - 1;
                                  const prevIdx =
                                    (idx - 1 + activeGroupDeckSummaries.length) %
                                    activeGroupDeckSummaries.length;
                                  setSelectedDeckId(activeGroupDeckSummaries[prevIdx].deck.id);
                                }}
                                className="min-h-[28px] min-w-[28px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131A29] flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <ChevronLeft className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label="Next deck"
                                onClick={() => {
                                  const idx = activeDeckNumber - 1;
                                  const nextIdx = (idx + 1) % activeGroupDeckSummaries.length;
                                  setSelectedDeckId(activeGroupDeckSummaries[nextIdx].deck.id);
                                }}
                                className="min-h-[28px] min-w-[28px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131A29] flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {activeDeckCards.map((row, idx) => (
                          <div
                            key={`${row.code}-${idx}`}
                            className="px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewCard({
                                    cardCode: row.code,
                                    cardName: row.cardName,
                                    imageUrl: row.imageUrl,
                                    color: row.color,
                                    subtitle: `${row.quantity}x in list · Own ${row.ownedQty}`,
                                  })
                                }
                                className="w-10 shrink-0 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#C81E2B]"
                                aria-label={`Zoom ${row.code}`}
                              >
                                <CardArtwork
                                  imageUrl={row.imageUrl}
                                  cardCode={row.code}
                                  cardName={row.cardName}
                                  color={row.color}
                                  rarity={row.isLeader ? 'L' : undefined}
                                  className="rounded-lg"
                                />
                              </button>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 text-xs flex-wrap">
                                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                                    {row.quantity}x
                                  </span>
                                  <span className="font-mono text-slate-600 dark:text-slate-300">
                                    {row.code}
                                  </span>
                                  {row.cardType && (
                                    <span className="text-slate-400">· {row.cardType}</span>
                                  )}
                                  {activeGroup.count > 1 && !row.isLeader && (
                                    <span
                                      className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                                        row.inclusionPercent >= 80
                                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                          : 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-semibold'
                                      }`}
                                      title={`Played in ${row.inclusionPercent}% of ${activeGroup.leaderName} decks`}
                                    >
                                      {row.inclusionPercent >= 80
                                        ? `${row.inclusionPercent}% core`
                                        : `${row.inclusionPercent}% tech`}
                                    </span>
                                  )}
                                </div>
                                <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                                  {row.cardName}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {row.missing === 0 ? (
                                <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                                  <CheckCircle2 className="w-4 h-4" />
                                  <span>Own {row.ownedQty}</span>
                                </span>
                              ) : (
                                <>
                                  <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-medium text-amber-700 dark:text-amber-400">
                                    <CircleAlert className="w-4 h-4" />
                                    <span>Need {row.missing}</span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => onQuickLookupCode(row.code)}
                                    aria-label={`Look up ${row.code}`}
                                    className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <Search className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        ))}
                        {activeDeckCards.length === 0 && (
                          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                            No cards match this filter.
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="px-4 sm:px-5 py-2.5 bg-slate-50/70 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                        <span className="font-medium">
                          Inclusion Rate Across All {activeGroup.count} {activeGroup.leaderName} Lists
                        </span>
                        <span className="font-mono tabular-nums">
                          {activeGroup.consensusCards.length} unique cards
                        </span>
                      </div>

                      <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {activeGroup.consensusCards.map((c) => {
                          const ownedQty = qtyMap.get(c.cardCode) ?? 0;
                          const targetQty = Math.round(c.avgQty);
                          const missing = Math.max(0, targetQty - ownedQty);
                          const meta = metaMap.get(c.cardCode);
                          const img = meta?.imageUrl ?? getOptcgFallbackImageUrl(c.cardCode);

                          return (
                            <div
                              key={c.cardCode}
                              className="px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3"
                            >
                              <div className="flex items-center gap-3 min-w-0 flex-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewCard({
                                      cardCode: c.cardCode,
                                      cardName: c.cardName,
                                      imageUrl: img,
                                      color: meta?.color || activeGroup.colors,
                                      subtitle: `Played in ${c.listsPlaying}/${c.totalLists} lists (${c.inclusionPercent}%) · avg ${c.avgQty}x`,
                                    })
                                  }
                                  className="w-10 shrink-0 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#C81E2B]"
                                >
                                  <CardArtwork
                                    imageUrl={img}
                                    cardCode={c.cardCode}
                                    cardName={c.cardName}
                                    color={meta?.color || activeGroup.colors}
                                    rarity={c.isLeader ? 'L' : undefined}
                                    className="rounded-lg"
                                  />
                                </button>

                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex items-center justify-between gap-2 text-xs">
                                    <span className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                                      {c.cardCode}
                                      {c.cardName !== c.cardCode ? ` · ${c.cardName}` : ''}
                                    </span>
                                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                                      {c.inclusionPercent}% ({c.listsPlaying}/{c.totalLists}) · avg{' '}
                                      {c.avgQty}x
                                    </span>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${
                                        c.inclusionPercent >= 80
                                          ? 'bg-[#C81E2B]'
                                          : c.inclusionPercent >= 40
                                            ? 'bg-slate-600 dark:bg-slate-400'
                                            : 'bg-slate-300 dark:bg-slate-600'
                                      }`}
                                      style={{ width: `${c.inclusionPercent}%` }}
                                    />
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                {missing === 0 ? (
                                  <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                                    <CheckCircle2 className="w-4 h-4" />
                                    <span>Own {ownedQty}</span>
                                  </span>
                                ) : (
                                  <>
                                    <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-medium text-amber-700 dark:text-amber-400">
                                      <CircleAlert className="w-4 h-4" />
                                      <span>Own {ownedQty}</span>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => onQuickLookupCode(c.cardCode)}
                                      aria-label={`Look up ${c.cardCode}`}
                                      className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                    >
                                      <Search className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </section>
              )}
            </div>
          )}
        </>
      )}

      {/* Card Zoom Lightbox */}
      {previewCard && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={previewCard.cardName}
          onClick={() => setPreviewCard(null)}
        >
          <div
            className="w-full max-w-xs bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">
                  {previewCard.cardCode}
                </div>
                <div className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                  {previewCard.cardName}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewCard(null)}
                aria-label="Close card preview"
                className="min-h-[40px] min-w-[40px] -mr-1 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <CardArtwork
              imageUrl={previewCard.imageUrl}
              cardCode={previewCard.cardCode}
              cardName={previewCard.cardName}
              color={previewCard.color}
            />

            {previewCard.subtitle && (
              <div className="text-xs font-mono text-slate-500 dark:text-slate-400 text-center">
                {previewCard.subtitle}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
