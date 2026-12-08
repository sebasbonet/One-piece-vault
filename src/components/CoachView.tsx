import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  Globe,
  Loader2,
  MessageSquareText,
  RotateCcw,
  Send,
} from 'lucide-react';
import type {
  CoachMessage,
  CoachPrefillRequest,
  SavedDeck,
  TournamentMetaDeck,
  VaultCard,
} from '../types';
import { buildVaultCoachContext, sendCoachMessage } from '../services/aiService';
import { normalizeCardCode } from '../utils/validators';

interface CoachViewProps {
  cards: VaultCard[];
  decks: SavedDeck[];
  prefill: CoachPrefillRequest | null;
  onConsumePrefill: () => void;
}

type FocusMode = 'binder' | 'deck' | 'meta' | 'card';

/**
 * Safely renders lightweight markdown (headings, bullet lists, inline **bold** and `code`)
 * without raw HTML injection.
 */
function FormattedCoachText({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);

  const renderInline = (line: string) => {
    const tokens = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return tokens.map((token, idx) => {
      if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
        return (
          <strong key={idx} className="font-semibold text-slate-900 dark:text-white">
            {token.slice(2, -2)}
          </strong>
        );
      }
      if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
        return (
          <code
            key={idx}
            className="font-mono text-[12px] px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
          >
            {token.slice(1, -1)}
          </code>
        );
      }
      return <React.Fragment key={idx}>{token}</React.Fragment>;
    });
  };

  return (
    <div className="space-y-2 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <div key={idx} className="h-1" />;

        if (line.startsWith('### ')) {
          return (
            <h4
              key={idx}
              className="font-display text-sm font-semibold text-slate-900 dark:text-white pt-1"
            >
              {renderInline(line.slice(4))}
            </h4>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <h3
              key={idx}
              className="font-display text-base font-semibold text-slate-900 dark:text-white pt-1.5"
            >
              {renderInline(line.slice(3))}
            </h3>
          );
        }
        if (/^[-*•]\s+/.test(line)) {
          return (
            <div key={idx} className="flex gap-2 pl-1">
              <span className="text-[#C81E2B] font-bold shrink-0" aria-hidden="true">
                ·
              </span>
              <span className="flex-1">{renderInline(line.replace(/^[-*•]\s+/, ''))}</span>
            </div>
          );
        }
        if (/^\d+\.\s+/.test(line)) {
          const match = line.match(/^(\d+\.)\s+(.*)$/);
          if (match) {
            return (
              <div key={idx} className="flex gap-2 pl-1">
                <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400 pt-0.5 shrink-0">
                  {match[1]}
                </span>
                <span className="flex-1">{renderInline(match[2])}</span>
              </div>
            );
          }
        }
        return <p key={idx}>{renderInline(line)}</p>;
      })}
    </div>
  );
}

export function CoachView({ cards, decks, prefill, onConsumePrefill }: CoachViewProps) {
  const [focusMode, setFocusMode] = useState<FocusMode>(decks.length > 0 ? 'deck' : 'binder');
  const [selectedDeckId, setSelectedDeckId] = useState<string>(decks[0]?.id ?? '');
  const [selectedMetaDeck, setSelectedMetaDeck] = useState<TournamentMetaDeck | null>(null);
  const [selectedCardId, setSelectedCardId] = useState<string>(cards[0]?.id ?? '');
  const [useWebSearch, setUseWebSearch] = useState(true);

  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Keep selectedDeckId valid when decks stream in
  useEffect(() => {
    if (!selectedDeckId && decks.length > 0) {
      setSelectedDeckId(decks[0].id);
    }
  }, [decks, selectedDeckId]);

  useEffect(() => {
    if (!selectedCardId && cards.length > 0) {
      setSelectedCardId(cards[0].id);
    }
  }, [cards, selectedCardId]);

  const activeSavedDeck = useMemo(
    () => (focusMode === 'deck' ? decks.find((d) => d.id === selectedDeckId) ?? null : null),
    [focusMode, decks, selectedDeckId],
  );

  const activeCard = useMemo(
    () => (focusMode === 'card' ? cards.find((c) => c.id === selectedCardId) ?? null : null),
    [focusMode, cards, selectedCardId],
  );

  const contextSummary = useMemo(
    () =>
      buildVaultCoachContext(
        cards,
        decks,
        activeSavedDeck,
        focusMode === 'meta' ? selectedMetaDeck : null,
        activeCard,
      ),
    [cards, decks, activeSavedDeck, focusMode, selectedMetaDeck, activeCard],
  );

  const sendPrompt = async (promptText: string, overrideContext?: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || sending) return;

    setErrorText(null);
    const userMsg: CoachMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: trimmed,
      timestamp: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInputText('');
    setSending(true);

    try {
      const { reply, sources } = await sendCoachMessage({
        message: trimmed,
        history: messages,
        contextSummary: overrideContext ?? contextSummary,
        useWebSearch,
      });

      const assistantMsg: CoachMessage = {
        id: `m_${Date.now()}`,
        role: 'model',
        text: reply,
        sources,
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Unable to get coaching response.');
    } finally {
      setSending(false);
    }
  };

  // Handle prefill requests coming from Saved Decks or Tournaments tab
  useEffect(() => {
    if (!prefill) return;

    if (prefill.deckId) {
      const deck = decks.find((d) => d.id === prefill.deckId) ?? null;
      setFocusMode('deck');
      setSelectedDeckId(prefill.deckId);
      setSelectedMetaDeck(null);
      if (prefill.prompt && deck) {
        const ctx = buildVaultCoachContext(cards, decks, deck, null, null);
        sendPrompt(prefill.prompt, ctx);
      }
    } else if (prefill.metaDeck) {
      setFocusMode('meta');
      setSelectedMetaDeck(prefill.metaDeck);
      if (prefill.prompt) {
        const ctx = buildVaultCoachContext(cards, decks, null, prefill.metaDeck, null);
        sendPrompt(prefill.prompt, ctx);
      }
    } else if (prefill.cardCode) {
      const target = cards.find(
        (c) => normalizeCardCode(c.cardCode) === normalizeCardCode(prefill.cardCode || ''),
      );
      if (target) {
        setFocusMode('card');
        setSelectedCardId(target.id);
      }
      if (prefill.prompt) {
        const ctx = buildVaultCoachContext(cards, decks, null, null, target ?? null);
        sendPrompt(prefill.prompt, ctx);
      }
    }

    onConsumePrefill();
  }, [prefill]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const quickPrompts = useMemo(() => {
    if (focusMode === 'deck' && activeSavedDeck) {
      return [
        `Audit "${activeSavedDeck.deckName}": evaluate curve, 2K counters, and win condition.`,
        `Suggest the best card upgrades for "${activeSavedDeck.deckName}" using cards I already own in my binder.`,
        `How should I mulligan and play "${activeSavedDeck.deckName}" into today's top tournament leaders?`,
        `Which missing cards in "${activeSavedDeck.deckName}" are highest priority to buy first?`,
      ];
    }
    if (focusMode === 'meta' && selectedMetaDeck) {
      return [
        `Compare "${selectedMetaDeck.deckName}" against my binder: what can I substitute with cards I already own?`,
        `Break down the key turn-by-turn DON!! curve for ${selectedMetaDeck.leaderCode} ${selectedMetaDeck.leaderName}.`,
        `What are the hardest matchups for "${selectedMetaDeck.deckName}" and how do I tech against them?`,
      ];
    }
    if (focusMode === 'card' && activeCard) {
      return [
        `Which leaders and archetypes get the most value out of ${activeCard.cardCode} ${activeCard.cardName}?`,
        `What cards in my binder combo best with ${activeCard.cardCode} ${activeCard.cardName}?`,
        `Explain key rules interactions, timing windows, and counter math for ${activeCard.cardCode}.`,
      ];
    }
    return [
      'Based on my binder inventory, which competitive meta decks am I closest to completing?',
      'Which cards in my binder are my strongest tournament staples right now?',
      'Review all my saved decks and tell me which one is best positioned for locals this week.',
      'What high-impact budget cards should I pick up to strengthen my overall collection?',
    ];
  }, [focusMode, activeSavedDeck, selectedMetaDeck, activeCard]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendPrompt(inputText);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Gemini TCG Coach
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Personalized One Piece TCG coaching grounded in your live Firestore binder and saved
            decks.
          </p>
        </div>

        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setMessages([]);
              setErrorText(null);
            }}
            className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>New Session</span>
          </button>
        )}
      </div>

      {/* Focus selector bar */}
      <section className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900">
            {(
              [
                ['deck', 'Saved Deck'],
                ['binder', 'Whole Binder'],
                ['card', 'Single Card'],
                ...(selectedMetaDeck ? ([['meta', 'Tournament Deck']] as const) : []),
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setFocusMode(mode)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  focusMode === mode
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={useWebSearch}
              onChange={(e) => setUseWebSearch(e.target.checked)}
              className="w-4 h-4 accent-[#C81E2B]"
            />
            <Globe className="w-3.5 h-3.5 text-slate-400" />
            <span>Live web meta & rulings search</span>
          </label>
        </div>

        {focusMode === 'deck' && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <label className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">
              Deck to coach:
            </label>
            {decks.length > 0 ? (
              <select
                value={selectedDeckId}
                onChange={(e) => setSelectedDeckId(e.target.value)}
                className="flex-1 min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm text-slate-900 dark:text-white"
              >
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.deckName} — {d.leaderCode} {d.leaderName} ({d.colors})
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-xs text-slate-500">
                No saved decks yet — switch to Whole Binder mode.
              </span>
            )}
          </div>
        )}

        {focusMode === 'card' && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <label className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">
              Card to analyze:
            </label>
            {cards.length > 0 ? (
              <select
                value={selectedCardId}
                onChange={(e) => setSelectedCardId(e.target.value)}
                className="flex-1 min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm text-slate-900 dark:text-white"
              >
                {cards.slice(0, 200).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.cardCode} — {c.cardName} ({c.color} · {c.quantity}x)
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-xs text-slate-500">
                Add cards to your binder first, or ask about any card code directly below.
              </span>
            )}
          </div>
        )}

        {focusMode === 'meta' && selectedMetaDeck && (
          <div className="text-xs text-slate-600 dark:text-slate-300">
            Coaching tournament deck:{' '}
            <span className="font-semibold text-slate-900 dark:text-white">
              {selectedMetaDeck.deckName}
            </span>{' '}
            ({selectedMetaDeck.leaderCode} · {selectedMetaDeck.tournament})
          </div>
        )}

        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
          Context synced: {cards.length} binder stacks · {decks.length} saved decks
        </div>
      </section>

      {/* Conversation feed */}
      <section className="bg-white dark:bg-[#131A29] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden flex flex-col min-h-[420px]">
        <div className="flex-1 p-4 sm:p-6 space-y-5 overflow-y-auto max-h-[60dvh]">
          {messages.length === 0 ? (
            <div className="space-y-5 py-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#C81E2B]/10 text-[#C81E2B] flex items-center justify-center shrink-0">
                  <MessageSquareText className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Ready to coach your decks and binder
                  </h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                    Pick a quick coaching prompt below or ask anything about curve optimization,
                    2000-counter ratios, budget replacements from your binder, or matchup lines.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {quickPrompts.map((prompt, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={sending}
                    onClick={() => sendPrompt(prompt)}
                    className="text-left p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#C81E2B]/50 hover:bg-slate-50 dark:hover:bg-slate-900/60 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-snug transition-colors"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[92%] sm:max-w-[82%] rounded-2xl px-4 py-3 ${
                    msg.role === 'user'
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm'
                      : 'bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {msg.role === 'user' ? (
                    <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>
                  ) : (
                    <div className="space-y-3">
                      <FormattedCoachText text={msg.text} />
                      {msg.sources && msg.sources.length > 0 && (
                        <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-x-4 gap-y-1.5">
                          {msg.sources.map((src, i) => (
                            <a
                              key={`${src.uri}-${i}`}
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] text-[#C81E2B] hover:underline max-w-[220px] truncate"
                            >
                              <ExternalLink className="w-3 h-3 shrink-0" />
                              <span className="truncate">{src.title}</span>
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}

          {sending && (
            <div className="flex items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-4 h-4 text-[#C81E2B] animate-spin" />
              <span>Analyzing your binder and decklist...</span>
            </div>
          )}

          {errorText && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-4 py-3 text-xs text-rose-800 dark:text-rose-200"
            >
              {errorText}
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {/* Composer */}
        <form
          onSubmit={handleSubmit}
          className="p-3 sm:p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 flex items-center gap-2"
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            maxLength={2000}
            placeholder="Ask about deck upgrades, 2K counters, matchups, or card combos..."
            className="flex-1 min-h-[46px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131A29] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#C81E2B]/30 focus:border-[#C81E2B]"
          />
          <button
            type="submit"
            disabled={sending || !inputText.trim()}
            aria-label="Send coaching question"
            className="min-h-[46px] px-4 sm:px-5 rounded-xl bg-[#C81E2B] hover:bg-[#A81622] text-white text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Ask</span>
          </button>
        </form>
      </section>
    </div>
  );
}
