import React, { useEffect, useState } from 'react';
import { Loader2, Minus, Plus, Search, Trash2, X } from 'lucide-react';
import {
  CARD_CONDITIONS,
  CARD_RARITIES,
  CARD_TYPES,
  type CardCondition,
  type CardRarity,
  type CardType,
  type VaultCard,
  type VaultCardInput,
} from '../types';
import { lookupOptcgCardByCode } from '../services/optcgService';
import {
  deriveSetCodeFromCardCode,
  normalizeCardCode,
  validateCardInput,
} from '../utils/validators';
import { CardArtwork } from './CardArtwork';

interface CardFormSheetProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialValue: VaultCardInput;
  existingCard?: VaultCard | null;
  duplicateCard?: VaultCard | null;
  onClose: () => void;
  onSubmit: (input: VaultCardInput) => Promise<void>;
  onIncrementDuplicate?: (card: VaultCard, addQty: number) => Promise<void>;
  onDelete?: (card: VaultCard) => Promise<void>;
}

export function CardFormSheet({
  open,
  mode,
  initialValue,
  existingCard,
  duplicateCard,
  onClose,
  onSubmit,
  onIncrementDuplicate,
  onDelete,
}: CardFormSheetProps) {
  const [form, setForm] = useState<VaultCardInput>(initialValue);
  const [submitting, setSubmitting] = useState(false);
  const [pullingCard, setPullingCard] = useState(false);
  const [pullStatus, setPullStatus] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm(initialValue);
      setErrorText(null);
      setPullStatus(null);
      setPullingCard(false);
      setConfirmDelete(false);
    }
  }, [open, initialValue]);

  if (!open) return null;

  const updateField = <K extends keyof VaultCardInput>(key: K, value: VaultCardInput[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleCodeBlur = () => {
    const normalized = normalizeCardCode(form.cardCode);
    setForm((prev) => ({
      ...prev,
      cardCode: normalized,
      setCode: prev.setCode.trim() ? prev.setCode : deriveSetCodeFromCardCode(normalized),
    }));
  };

  const handlePullCardInfo = async () => {
    const normalized = normalizeCardCode(form.cardCode);
    if (!normalized || pullingCard) return;
    setPullingCard(true);
    setPullStatus(null);
    setErrorText(null);
    try {
      const hit = await lookupOptcgCardByCode(normalized);
      if (hit) {
        setForm((prev) => ({
          ...prev,
          cardCode: hit.cardCode,
          cardName: hit.cardName,
          setCode: hit.setCode,
          setName: hit.setName,
          color: hit.color,
          cardType: hit.cardType,
          rarity: hit.rarity,
          costOrLife: hit.costOrLife,
          power: hit.power,
          counter: hit.counter,
          unitPriceUsd: hit.unitPriceUsd > 0 ? hit.unitPriceUsd : prev.unitPriceUsd,
          imageUrl: hit.imageUrl ?? prev.imageUrl,
        }));
        setPullStatus(`Pulled ${hit.cardName} (${hit.color} · ${hit.cardType})`);
      } else {
        setForm((prev) => ({
          ...prev,
          cardCode: normalized,
          setCode: prev.setCode.trim() ? prev.setCode : deriveSetCodeFromCardCode(normalized),
        }));
        setPullStatus(`No catalog entry found for ${normalized} — fill details manually.`);
      }
    } finally {
      setPullingCard(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);

    const check = validateCardInput(form);
    if (!check.valid) {
      setErrorText(check.errors.join(' '));
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(check.sanitized);
      onClose();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Could not save card to Firestore.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddToDuplicate = async () => {
    if (!duplicateCard || !onIncrementDuplicate) return;
    setSubmitting(true);
    setErrorText(null);
    try {
      await onIncrementDuplicate(duplicateCard, Math.max(1, form.quantity));
      onClose();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Could not update existing card.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteClick = async () => {
    if (!existingCard || !onDelete) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSubmitting(true);
    setErrorText(null);
    try {
      await onDelete(existingCard);
      onClose();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Could not delete card.');
    } finally {
      setSubmitting(false);
    }
  };

  const lineTotal = (Number(form.quantity) || 0) * (Number(form.unitPriceUsd) || 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'create' ? 'Add card to collection' : 'Edit collection card'}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[92dvh] flex flex-col bg-white dark:bg-[#131A29] rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag handle (mobile) + header */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
          <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              {mode === 'create' ? 'Add Card to Binder' : 'Edit Card Details'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {mode === 'create'
                ? 'Review card metadata, condition, and market price before saving.'
                : `Updating ${existingCard?.cardCode || form.cardCode}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable form body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
          {errorText && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-4 py-3 text-xs text-rose-800 dark:text-rose-200"
            >
              {errorText}
            </div>
          )}

          {mode === 'create' && duplicateCard && onIncrementDuplicate && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-amber-900 dark:text-amber-200">
                You already own{' '}
                <span className="font-mono font-semibold">{duplicateCard.quantity}x</span>{' '}
                {duplicateCard.cardCode} ({duplicateCard.condition}
                {duplicateCard.parallelArt ? ', Alt Art' : ''}). Add to existing stack instead?
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={handleAddToDuplicate}
                className="min-h-[40px] px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
              >
                Add +{form.quantity} to Stack
              </button>
            </div>
          )}

          {/* Top preview + primary fields */}
          <div className="flex flex-col sm:flex-row gap-5">
            <div className="w-28 sm:w-32 shrink-0 mx-auto sm:mx-0">
              <CardArtwork
                imageUrl={form.imageUrl}
                cardCode={form.cardCode}
                cardName={form.cardName}
                color={form.color}
                rarity={form.rarity}
                parallelArt={form.parallelArt}
              />
            </div>

            <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Card Code *
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    required
                    maxLength={24}
                    value={form.cardCode}
                    onChange={(e) => {
                      updateField('cardCode', e.target.value);
                      setPullStatus(null);
                    }}
                    onBlur={handleCodeBlur}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handlePullCardInfo();
                      }
                    }}
                    placeholder="OP09-093"
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
                  />
                  <button
                    type="button"
                    disabled={pullingCard || !form.cardCode.trim()}
                    onClick={handlePullCardInfo}
                    title="Pull card details by reference number"
                    className="min-h-[44px] px-3 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1 disabled:opacity-45 whitespace-nowrap shrink-0"
                  >
                    {pullingCard ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    <span>Pull</span>
                  </button>
                </div>
                {pullStatus && (
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {pullStatus}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Set Code *
                </label>
                <input
                  type="text"
                  required
                  maxLength={20}
                  value={form.setCode}
                  onChange={(e) => updateField('setCode', e.target.value)}
                  placeholder="OP-09"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Card Name *
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={form.cardName}
                  onChange={(e) => updateField('cardName', e.target.value)}
                  placeholder="Marshall.D.Teach"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Set Name
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={form.setName}
                  onChange={(e) => updateField('setName', e.target.value)}
                  placeholder="Emperors in the New World"
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
                />
              </div>
            </div>
          </div>

          {/* Quantity, Price, Condition */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Quantity (1–999)
              </label>
              <div className="flex items-center border border-slate-300 dark:border-slate-700 rounded-xl overflow-hidden bg-white dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => updateField('quantity', Math.max(1, form.quantity - 1))}
                  aria-label="Decrease quantity"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <input
                  type="number"
                  min={1}
                  max={999}
                  step={1}
                  required
                  value={form.quantity}
                  onChange={(e) =>
                    updateField('quantity', Math.max(1, Math.min(999, parseInt(e.target.value, 10) || 1)))
                  }
                  className="w-full min-h-[44px] text-center font-mono tabular-nums text-sm bg-transparent text-slate-900 dark:text-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => updateField('quantity', Math.min(999, form.quantity + 1))}
                  aria-label="Increase quantity"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Unit Price (USD)
              </label>
              <input
                type="number"
                min={0}
                max={100000}
                step="0.01"
                required
                value={form.unitPriceUsd}
                onChange={(e) => updateField('unitPriceUsd', Math.max(0, Number(e.target.value) || 0))}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
              />
              <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Stack value: ${lineTotal.toFixed(2)}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Condition
              </label>
              <select
                value={form.condition}
                onChange={(e) => updateField('condition', e.target.value as CardCondition)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
              >
                {CARD_CONDITIONS.map((cond) => (
                  <option key={cond} value={cond}>
                    {cond}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Classification & Stats */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Color *
              </label>
              <input
                type="text"
                required
                maxLength={40}
                value={form.color}
                onChange={(e) => updateField('color', e.target.value)}
                placeholder="Black"
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Type
              </label>
              <select
                value={form.cardType}
                onChange={(e) => updateField('cardType', e.target.value as CardType)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
              >
                {CARD_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Rarity
              </label>
              <select
                value={form.rarity}
                onChange={(e) => updateField('rarity', e.target.value as CardRarity)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
              >
                {CARD_RARITIES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-end">
              <label className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 cursor-pointer select-none">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  Parallel Art
                </span>
                <input
                  type="checkbox"
                  checked={form.parallelArt}
                  onChange={(e) => updateField('parallelArt', e.target.checked)}
                  className="w-4 h-4 accent-[#C81E2B]"
                />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                {form.cardType === 'Leader' ? 'Life (0–20)' : 'Cost (0–20)'}
              </label>
              <input
                type="number"
                min={0}
                max={20}
                step={1}
                value={form.costOrLife}
                onChange={(e) =>
                  updateField('costOrLife', Math.max(0, Math.min(20, parseInt(e.target.value, 10) || 0)))
                }
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Power
              </label>
              <input
                type="number"
                min={0}
                max={30000}
                step={1000}
                value={form.power}
                onChange={(e) =>
                  updateField('power', Math.max(0, Math.min(30000, parseInt(e.target.value, 10) || 0)))
                }
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Counter
              </label>
              <input
                type="number"
                min={0}
                max={10000}
                step={1000}
                value={form.counter}
                onChange={(e) =>
                  updateField('counter', Math.max(0, Math.min(10000, parseInt(e.target.value, 10) || 0)))
                }
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
              />
            </div>
          </div>

          {/* Optional fields */}
          <div className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Artwork URL (optional, max 500 chars)
              </label>
              <input
                type="url"
                maxLength={500}
                value={form.imageUrl ?? ''}
                onChange={(e) => updateField('imageUrl', e.target.value || null)}
                placeholder="https://optcgapi.com/media/static/Card_Images/..."
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Notes (optional, max 500 chars)
              </label>
              <textarea
                rows={2}
                maxLength={500}
                value={form.notes ?? ''}
                onChange={(e) => updateField('notes', e.target.value || null)}
                placeholder="Binder page, trade availability, PSA grade..."
                className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
              />
            </div>
          </div>

          {/* Footer actions inside form so Enter submits */}
          <div className="pt-3 pb-safe border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            {mode === 'edit' && existingCard && onDelete ? (
              <button
                type="button"
                disabled={submitting}
                onClick={handleDeleteClick}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  confirmDelete
                    ? 'bg-rose-600 text-white hover:bg-rose-700'
                    : 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                }`}
              >
                <Trash2 className="w-4 h-4" />
                <span>{confirmDelete ? 'Confirm Delete' : 'Delete'}</span>
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-sm font-semibold transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                {submitting ? 'Saving...' : mode === 'create' ? 'Save Card' : 'Save Changes'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
