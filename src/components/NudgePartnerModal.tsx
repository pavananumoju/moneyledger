import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Eraser, Send, Users, X } from 'lucide-react';
import { useModalScrollLock } from '../hooks/useModalScrollLock';
import { sendPartnerNudge } from '../services/householdService';
import type { CurrencyCode, HouseholdMember } from '../types';
import { formatMoney } from '../utils/finance';

export interface NudgeTargetContext {
  id?: string;
  name?: string;
  budgetLimit?: number;
  splitRatio?: number;
  totalSpent?: number;
  settlementGap?: number | null;
}

interface NudgePartnerModalProps {
  isOpen: boolean;
  onClose: () => void;
  householdId: string;
  currentUid: string;
  currentName: string;
  currency: CurrencyCode;
  members: HouseholdMember[];
  targetCategory?: NudgeTargetContext | null;
  overallSharedSpent?: number;
  overallSharedGap?: number;
  onSuccessToast: (msg: string) => void;
}

export const NudgePartnerModal: React.FC<NudgePartnerModalProps> = ({
  isOpen,
  onClose,
  householdId,
  currentUid,
  currentName,
  currency,
  members,
  targetCategory = null,
  overallSharedSpent = 0,
  overallSharedGap = 0,
  onSuccessToast,
}) => {
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const backdropRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useModalScrollLock(isOpen, backdropRef);

  const nudgePartners = useMemo(
    () => members.filter((m) => m.uid !== currentUid),
    [members, currentUid]
  );

  const primaryPartnerName =
    nudgePartners.length === 1
      ? nudgePartners[0].displayName
      : nudgePartners.length > 1
        ? nudgePartners.map((p) => p.displayName).join(', ')
        : '';

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    const firstName =
      nudgePartners.length === 1
        ? nudgePartners[0].displayName.trim().split(' ')[0]
        : '';
    const greeting = firstName ? `Hi ${firstName}, ` : '';

    if (targetCategory?.name) {
      const totalSpent = targetCategory.totalSpent ?? 0;
      const gap = targetCategory.settlementGap ?? 0;
      const sharePct = (100 - (targetCategory.splitRatio || 50)) / 100;
      const suggested =
        gap > 0
          ? gap
          : Math.round(totalSpent * sharePct) ||
            Math.round((targetCategory.budgetLimit || 10000) * 0.5);

      if (gap > 0) {
        setMessage(
          `${greeting}quick update on ${targetCategory.name}: total is ${formatMoney(
            totalSpent,
            currency
          )}. Your share difference is ${formatMoney(
            gap,
            currency
          )} — did you check the recent updates?`
        );
      } else {
        setMessage(
          `${greeting}quick update on ${targetCategory.name}: logged ${formatMoney(
            totalSpent,
            currency
          )} so far (suggested share ~${formatMoney(
            suggested,
            currency
          )}). Did you check the recent updates?`
        );
      }
    } else if (overallSharedGap > 0) {
      setMessage(
        `${greeting}did you check the recent updates on our shared ledger? Total shared spend is ${formatMoney(
          overallSharedSpent,
          currency
        )} (difference ${formatMoney(overallSharedGap, currency)}).`
      );
    } else if (overallSharedSpent > 0) {
      setMessage(
        `${greeting}did you check the recent updates on our shared ledger? Shared spend so far is ${formatMoney(
          overallSharedSpent,
          currency
        )}.`
      );
    } else {
      setMessage(`${greeting}hey, did you check the recent updates on our shared ledger?`);
    }
  }, [isOpen, targetCategory, nudgePartners, currency, overallSharedSpent, overallSharedGap]);

  const handleClearMessage = () => {
    setMessage('');
    window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 10);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = message.trim();
    if (!trimmed) {
      setError('Please enter a message to send.');
      return;
    }
    setSending(true);
    setError(null);
    try {
      await sendPartnerNudge(
        householdId,
        currentUid,
        currentName,
        targetCategory?.id || '',
        targetCategory?.name || '',
        0,
        trimmed
      );
      onSuccessToast(
        primaryPartnerName
          ? `Nudge sent to ${primaryPartnerName}`
          : 'Nudge sent to partner'
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send nudge right now.');
    } finally {
      setSending(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          ref={backdropRef}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm sm:p-4 overflow-hidden touch-none overscroll-none"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              onClose();
            }
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="w-full max-w-full sm:max-w-md max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden overscroll-none touch-pan-y"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-3 shrink-0 touch-none" />

            <div className="px-6 pt-4 pb-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0 touch-none select-none">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                  Nudge {nudgePartners.length === 1 ? nudgePartners[0].displayName : 'Partner'}
                  {targetCategory?.name ? ` · ${targetCategory.name}` : ''}
                </h3>
                {primaryPartnerName && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    Partner:{' '}
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {primaryPartnerName}
                    </span>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                aria-label="Close nudge dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmit}
              className="flex-1 w-full max-w-full overflow-y-auto overflow-x-hidden overscroll-contain p-6 space-y-4 touch-pan-y"
            >
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 px-3.5 py-2.5 flex items-start gap-2.5">
                <Users className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1 space-y-1">
                  {nudgePartners.length > 0 ? (
                    <ul className="space-y-1">
                      {nudgePartners.map((p) => {
                        const tag = p.isRestoredPending
                          ? 'Invite pending · WhatsApp ready'
                          : 'Synced';
                        return (
                          <li key={p.uid} className="text-xs text-slate-900 dark:text-white flex flex-wrap items-center gap-x-1.5">
                            <span className="font-semibold">{p.displayName}</span>
                            {p.email && (
                              <span className="text-[11px] text-slate-500 dark:text-slate-400 break-all">
                                ({p.email})
                              </span>
                            )}
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              · {tag}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Partner not connected yet — send via WhatsApp below or invite in Settings.
                    </p>
                  )}
                </div>
              </div>

              {error && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Message
                  </label>
                  {message.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearMessage}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
                    >
                      <Eraser className="w-3 h-3" />
                      Clear
                    </button>
                  )}
                </div>
                <textarea
                  ref={textareaRef}
                  rows={4}
                  required
                  maxLength={300}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="e.g. hey did you check recent updates?"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
                <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500 text-right font-mono">
                  {message.length}/300
                </p>
              </div>

              <div className="space-y-2.5">
                <button
                  type="submit"
                  disabled={sending || !message.trim()}
                  className="w-full min-h-[46px] rounded-xl bg-amber-600 text-sm font-semibold text-white hover:bg-amber-700 inline-flex items-center justify-center gap-2 disabled:opacity-60 transition-colors"
                >
                  <Send className="w-4 h-4" />
                  {sending ? 'Sending Nudge...' : 'Send Real-Time Nudge'}
                </button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(message.trim() || 'Hey! Did you check our shared ledger?')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[44px] rounded-xl bg-[#25D366] hover:bg-[#1EBE5D] text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2"
                >
                  <svg className="w-4 h-4 fill-current shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm5.79 14.08c-.24.68-1.41 1.3-1.95 1.38-.5.07-1.13.1-1.82-.12-.42-.13-.96-.31-1.65-.61-2.9-1.25-4.79-4.17-4.94-4.36-.14-.19-1.18-1.57-1.18-3 0-1.43.75-2.13 1.01-2.42.27-.29.58-.36.77-.36.19 0 .39 0 .56.01.18.01.42-.07.66.5.24.58.82 2 .89 2.15.07.15.12.32.02.51-.1.19-.15.32-.29.49-.15.17-.31.38-.44.51-.15.15-.3.31-.13.6.17.29.76 1.25 1.63 2.02 1.12.99 2.06 1.3 2.35 1.45.29.15.46.12.63-.07.17-.19.72-.84.91-1.13.19-.29.39-.24.65-.15.27.1 1.69.8 1.98.94.29.15.48.22.55.34.07.12.07.7-.17 1.38z" />
                  </svg>
                  Share Nudge on WhatsApp
                </a>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
