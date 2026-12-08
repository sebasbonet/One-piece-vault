import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import type { VaultCard, VaultCardInput } from '../types';
import type { BatchImportSummary } from '../services/firestoreService';
import {
  cardStackKey,
  parseCollectionImportText,
  type CollectionImportMode,
  type ParsedImportResult,
} from '../utils/collectionImportParser';
import { CardArtwork } from './CardArtwork';

interface ImportCollectionSheetProps {
  open: boolean;
  existingCards: VaultCard[];
  onClose: () => void;
  onConfirmImport: (
    items: VaultCardInput[],
    mode: CollectionImportMode,
    onProgress: (completed: number, total: number) => void,
  ) => Promise<BatchImportSummary>;
}

const IMPORT_MODES: Array<{
  key: CollectionImportMode;
  label: string;
  description: string;
}> = [
  {
    key: 'merge_add',
    label: 'Add Quantities',
    description: 'Adds uploaded counts to matching stacks and creates new cards. Safe default.',
  },
  {
    key: 'merge_overwrite',
    label: 'Update Matching',
    description: 'Overwrites quantity, price & notes on matching stacks and adds new cards.',
  },
  {
    key: 'replace_all',
    label: 'Replace Binder',
    description: 'Matches your entire binder to the file (removes cards not in this upload).',
  },
];

export function ImportCollectionSheet({
  open,
  existingCards,
  onClose,
  onConfirmImport,
}: ImportCollectionSheetProps) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedImportResult | null>(null);
  const [mode, setMode] = useState<CollectionImportMode>('merge_add');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [dragActive, setDragActive] = useState(false);

  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setFileName(null);
      setParsed(null);
      setMode('merge_add');
      setConfirmReplace(false);
      setPasteMode(false);
      setPasteText('');
      setDragActive(false);
      setImporting(false);
      setProgress(null);
      setErrorText(null);
    }
  }, [open]);

  const existingStackMap = useMemo(() => {
    const map = new Map<string, VaultCard>();
    for (const c of existingCards) {
      const key = cardStackKey(c.cardCode, c.parallelArt, c.condition);
      if (!map.has(key)) map.set(key, c);
    }
    return map;
  }, [existingCards]);

  const diffStats = useMemo(() => {
    if (!parsed) {
      return { newCount: 0, existingCount: 0, totalCopies: 0, toDelete: 0 };
    }
    let newCount = 0;
    let existingCount = 0;
    let totalCopies = 0;
    const touchedIds = new Set<string>();

    for (const item of parsed.items) {
      totalCopies += item.quantity;
      const match = existingStackMap.get(
        cardStackKey(item.cardCode, item.parallelArt, item.condition),
      );
      if (match) {
        existingCount++;
        touchedIds.add(match.id);
      } else {
        newCount++;
      }
    }

    const toDelete =
      mode === 'replace_all'
        ? existingCards.filter((c) => !touchedIds.has(c.id)).length
        : 0;

    return { newCount, existingCount, totalCopies, toDelete };
  }, [parsed, existingStackMap, existingCards, mode]);

  if (!open) return null;

  const processText = (text: string, sourceName: string) => {
    setErrorText(null);
    const result = parseCollectionImportText(text, sourceName, existingCards);
    if (result.items.length === 0) {
      setParsed(null);
      setFileName(null);
      setErrorText(
        result.warnings[0] ||
          'No valid card rows found. Upload a Grand Line Vault CSV export, a CSV with a Card Code column, JSON array, or lines like "4xOP09-093".',
      );
      return;
    }
    setFileName(sourceName);
    setParsed(result);
    setPasteMode(false);
  };

  const handleFilePicked = async (file: File | null | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      processText(text, file.name);
    } catch {
      setErrorText('Unable to read the selected file.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await handleFilePicked(file);
    }
  };

  const handleRunImport = async () => {
    if (!parsed || parsed.items.length === 0 || importing) return;
    if (mode === 'replace_all' && !confirmReplace) return;

    setImporting(true);
    setErrorText(null);
    setProgress({ done: 0, total: parsed.items.length });
    try {
      await onConfirmImport(parsed.items, mode, (done, total) => {
        setProgress({ done, total });
      });
      onClose();
    } catch (err) {
      setErrorText(
        err instanceof Error
          ? err.message
          : 'Unable to sync imported cards to Firestore.',
      );
    } finally {
      setImporting(false);
    }
  };

  const canSubmit =
    Boolean(parsed && parsed.items.length > 0) &&
    !importing &&
    (mode !== 'replace_all' || confirmReplace);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Import collection"
      onClick={() => {
        if (!importing) onClose();
      }}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[92dvh] flex flex-col bg-white dark:bg-[#131A29] rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
          <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              Import Collection
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Upload a CSV (Grand Line Vault export or TCG CSV), JSON file, or plain card list.
            </p>
          </div>
          <button
            type="button"
            disabled={importing}
            onClick={onClose}
            aria-label="Close import modal"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Hidden native file input */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,.json,.txt,text/csv,application/json,text/plain"
          className="hidden"
          onChange={(e) => handleFilePicked(e.target.files?.[0])}
        />

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
          {errorText && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-4 py-3 text-xs text-rose-800 dark:text-rose-200"
            >
              {errorText}
            </div>
          )}

          {/* File drop zone / selector */}
          {!parsed ? (
            <div className="space-y-4">
              {!pasteMode ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={handleDrop}
                  className={`rounded-2xl border-2 border-dashed p-8 text-center transition-colors space-y-3 ${
                    dragActive
                      ? 'border-[#C81E2B] bg-[#C81E2B]/5'
                      : 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40'
                  }`}
                >
                  <FileSpreadsheet className="w-9 h-9 text-slate-400 mx-auto" />
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      Drop your collection file here
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                      Supports Grand Line Vault CSV exports, generic CSVs with a Card Code column, JSON arrays, or text lists like <span className="font-mono">4xOP09-093</span>.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[44px] px-5 py-2 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2"
                    >
                      <Upload className="w-4 h-4" />
                      <span>Choose File (.csv, .json, .txt)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPasteMode(true)}
                      className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Paste Text / CSV
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Paste CSV, JSON, or Card List
                    </label>
                    <button
                      type="button"
                      onClick={() => setPasteMode(false)}
                      className="text-xs text-[#C81E2B] font-medium hover:underline"
                    >
                      Switch to file upload
                    </button>
                  </div>
                  <textarea
                    rows={7}
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    placeholder={'4xOP09-093 Marshall.D.Teach\n2xOP13-004 Sabo\n\nOr paste full CSV / JSON contents...'}
                    className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={!pasteText.trim()}
                      onClick={() => processText(pasteText, 'pasted_collection.txt')}
                      className="min-h-[42px] px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold disabled:opacity-45"
                    >
                      Preview Import
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {/* File summary bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white truncate">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="truncate">{fileName}</span>
                    <span className="font-mono uppercase text-[10px] text-slate-400">
                      ({parsed.detectedFormat})
                    </span>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                    {parsed.items.length} card stacks · {diffStats.totalCopies.toLocaleString()} copies ·{' '}
                    {diffStats.newCount} new · {diffStats.existingCount} matching existing
                    {parsed.skippedRows > 0 ? ` · ${parsed.skippedRows} skipped` : ''}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={importing}
                  onClick={() => {
                    setParsed(null);
                    setFileName(null);
                    setConfirmReplace(false);
                  }}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Change File
                </button>
              </div>

              {/* Import mode selector */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  How should imported cards sync with your binder?
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {IMPORT_MODES.map((opt) => {
                    const active = mode === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        disabled={importing}
                        onClick={() => {
                          setMode(opt.key);
                          setConfirmReplace(false);
                        }}
                        className={`text-left p-3 rounded-xl border transition-colors ${
                          active
                            ? opt.key === 'replace_all'
                              ? 'border-rose-600 bg-rose-50/70 dark:bg-rose-950/30 ring-1 ring-rose-600/20'
                              : 'border-[#C81E2B] bg-[#C81E2B]/5 ring-1 ring-[#C81E2B]/20'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          {opt.label}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                          {opt.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Extra guard for Replace Entire Binder */}
              {mode === 'replace_all' && (
                <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={confirmReplace}
                    onChange={(e) => setConfirmReplace(e.target.checked)}
                    disabled={importing}
                    className="mt-0.5 w-4 h-4 accent-rose-600 shrink-0"
                  />
                  <div className="text-xs text-rose-900 dark:text-rose-200 leading-relaxed">
                    <span className="font-semibold inline-flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Confirm full replacement:
                    </span>{' '}
                    This will permanently delete{' '}
                    <span className="font-mono font-semibold">{diffStats.toDelete}</span> existing
                    binder {diffStats.toDelete === 1 ? 'stack' : 'stacks'} not present in this file.
                  </div>
                </label>
              )}

              {/* Preview rows */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Preview ({Math.min(50, parsed.items.length)} of {parsed.items.length} stacks)
                  </span>
                  <span className="font-mono">Condition · Qty</span>
                </div>

                <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                  {parsed.items.slice(0, 50).map((item, idx) => {
                    const match = existingStackMap.get(
                      cardStackKey(item.cardCode, item.parallelArt, item.condition),
                    );
                    const resultQty = match
                      ? mode === 'merge_add'
                        ? Math.min(999, match.quantity + item.quantity)
                        : item.quantity
                      : item.quantity;

                    return (
                      <div
                        key={`${item.cardCode}-${item.parallelArt}-${item.condition}-${idx}`}
                        className="flex items-center justify-between gap-2.5 px-3 py-2 bg-white dark:bg-slate-900/40"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <CardArtwork
                            imageUrl={item.imageUrl}
                            cardCode={item.cardCode}
                            cardName={item.cardName}
                            color={item.color}
                            rarity={item.rarity}
                            parallelArt={item.parallelArt}
                            className="w-8 shrink-0 rounded-md"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs">
                              <span className="font-mono font-semibold text-slate-900 dark:text-white">
                                {item.cardCode}
                              </span>
                              <span className="text-slate-400 font-mono">
                                {item.rarity} · {item.condition}
                              </span>
                              {item.parallelArt && (
                                <span className="text-amber-600 dark:text-amber-400 font-mono text-[10px]">
                                  ALT
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
                              {item.cardName}
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0 font-mono tabular-nums text-xs">
                          {match ? (
                            <div className="text-slate-900 dark:text-white font-semibold">
                              {match.quantity} → {resultQty}x
                            </div>
                          ) : (
                            <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                              + {item.quantity}x
                            </div>
                          )}
                          {item.unitPriceUsd > 0 && (
                            <div className="text-[10px] text-slate-400">
                              ${item.unitPriceUsd.toFixed(2)}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Sync progress bar */}
              {importing && progress && (
                <div className="space-y-1.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200">
                    <span className="flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C81E2B]" />
                      Syncing to Firestore...
                    </span>
                    <span className="font-mono tabular-nums">
                      {progress.done} / {progress.total}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-[#C81E2B] transition-all duration-200"
                      style={{
                        width: `${
                          progress.total > 0
                            ? Math.round((progress.done / progress.total) * 100)
                            : 100
                        }%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 pb-safe border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={importing}
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={handleRunImport}
            className="min-h-[44px] px-5 py-2 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors disabled:opacity-45"
          >
            {importing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Importing...</span>
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" />
                <span>
                  {parsed ? `Sync ${parsed.items.length} Stacks` : 'Sync to Vault'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
