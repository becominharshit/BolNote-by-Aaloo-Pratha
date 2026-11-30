import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ClipboardList,
  Copy,
  Download,
  Package,
  ShieldCheck,
  Trash2,
  Users,
  Utensils,
} from 'lucide-react';
import {
  formatAgeGroupLabel,
  formatPoshanCopyAll,
  formatPoshanCopyRow,
  formatTimeShort,
} from '../core/poshan';
import { CENTRE_NAME } from '../core/seedData';
import type { AgeGroup, ChildVisit } from '../core/types';

interface AajKiListScreenProps {
  visits: ChildVisit[];
  onExportCsv: () => void;
  onDeleteVisit: (id: string) => void;
  onGoToRecord: () => void;
}

type AgeFilter = 'all' | AgeGroup;

const AGE_FILTERS: { value: AgeFilter; label: string }[] = [
  { value: 'all', label: 'All Ages' },
  { value: '0-6m', label: '0–6m' },
  { value: '6m-3y', label: '6m–3y' },
  { value: '3y-6y', label: '3y–6y' },
];

export const AajKiListScreen: React.FC<AajKiListScreenProps> = ({
  visits,
  onExportCsv,
  onDeleteVisit,
  onGoToRecord,
}) => {
  const [ageFilter, setAgeFilter] = useState<AgeFilter>('all');
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedRowId, setCopiedRowId] = useState<string | null>(null);

  const filteredVisits = useMemo(() => {
    if (ageFilter === 'all') return visits;
    return visits.filter((v) => v.age_group === ageFilter);
  }, [visits, ageFilter]);

  const stats = useMemo(() => {
    const thr = visits.filter((v) => v.ration_given === 'THR').length;
    const hcm = visits.filter((v) => v.ration_given === 'HCM').length;
    const flagged = visits.filter((v) => v.guardrailNotes.length > 0).length;
    return { total: visits.length, thr, hcm, flagged };
  }, [visits]);

  const todayLabel = new Date().toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  const handleCopyAll = async () => {
    const text = formatPoshanCopyAll(filteredVisits, CENTRE_NAME);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopiedAll(true);
    window.setTimeout(() => setCopiedAll(false), 2500);
  };

  const handleCopyRow = async (visit: ChildVisit) => {
    const text = formatPoshanCopyRow(visit);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback silent
    }
    setCopiedRowId(visit.id);
    window.setTimeout(() => setCopiedRowId(null), 1800);
  };

  return (
    <div className="space-y-6">
      {/* Header + 1-tap Copy & CSV Export */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Aaj ki List (आज की सूची)
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {CENTRE_NAME} · {todayLabel} · Poshan Tracker Field Order
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleCopyAll()}
            disabled={filteredVisits.length === 0}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-45 transition-colors cursor-pointer"
          >
            {copiedAll ? (
              <>
                <Check className="w-4 h-4" aria-hidden="true" />
                Copied for Poshan Tracker
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" aria-hidden="true" />
                1-Tap Copy List
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onExportCsv}
            disabled={visits.length === 0}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-45 transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Semantic KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div
          data-testid="kpi-total-visits"
          className="bg-white border border-black/[0.06] squircle-card p-4 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Total Visits Today</p>
            <span className="w-7 h-7 rounded-lg bg-[#F5F5F7] text-slate-700 flex items-center justify-center shrink-0">
              <Users className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {stats.total}
          </p>
        </div>

        <div
          data-testid="kpi-thr"
          className="bg-white border border-teal-600/20 squircle-card p-4 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-teal-800">THR Distributed</p>
            <span className="w-7 h-7 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
              <Package className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-teal-800">
            {stats.thr}
          </p>
        </div>

        <div
          data-testid="kpi-hcm"
          className="bg-white border border-sky-600/20 squircle-card p-4 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-sky-900">HCM Served</p>
            <span className="w-7 h-7 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
              <Utensils className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {stats.hcm}
          </p>
        </div>

        <div
          data-testid="kpi-who-flags"
          data-status={stats.flagged === 0 ? 'clear' : 'flagged'}
          className={`squircle-card p-4 space-y-2 border ${
            stats.flagged === 0
              ? 'bg-emerald-50/75 border-emerald-200/90'
              : 'bg-amber-50/85 border-amber-300/90'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p
              className={`text-xs font-medium ${
                stats.flagged === 0 ? 'text-emerald-900' : 'text-amber-900'
              }`}
            >
              WHO Guardrail Flags
            </p>
            <span
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                stats.flagged === 0
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {stats.flagged === 0 ? (
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <p
              className={`text-2xl font-bold font-mono tabular-nums ${
                stats.flagged === 0 ? 'text-emerald-800' : 'text-amber-900'
              }`}
            >
              {stats.flagged}
            </p>
            <span
              className={`text-[11px] font-semibold ${
                stats.flagged === 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {stats.flagged === 0 ? 'All clear' : 'Review flagged'}
            </span>
          </div>
        </div>
      </div>

      {/* Age Group Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex items-center gap-1 p-1 bg-[#F5F5F7] border border-black/[0.06] rounded-xl overflow-x-auto max-w-full"
          role="group"
          aria-label="Filter visits by age group"
          data-testid="age-filter-group"
        >
          {AGE_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setAgeFilter(f.value)}
              aria-pressed={ageFilter === f.value}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                ageFilter === f.value
                  ? 'bg-teal-700 text-white shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <p className="text-xs text-slate-500 font-mono tabular-nums">
          Showing {filteredVisits.length} of {visits.length} records
        </p>
      </div>

      {/* Empty State */}
      {filteredVisits.length === 0 ? (
        <div className="bg-white border border-black/[0.06] squircle-card p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#F5F5F7] text-slate-500 flex items-center justify-center mx-auto">
            <ClipboardList className="w-6 h-6" aria-hidden="true" />
          </div>
          <h2 className="text-base font-semibold text-slate-900">
            {visits.length === 0 ? 'No Visits Logged Today' : 'No Visits in Selected Age Group'}
          </h2>
          <p className="text-sm text-slate-500">
            {visits.length === 0
              ? 'Record and confirm a child visit to build today’s Poshan Tracker sheet.'
              : 'Select "All Ages" to view all recorded visits.'}
          </p>
          {visits.length === 0 && (
            <button
              type="button"
              onClick={onGoToRecord}
              className="min-h-[44px] px-5 py-2 squircle-control bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              Record First Visit
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Desktop Poshan Tracker Table (exact field order with bilingual headers) */}
          <div className="hidden md:block bg-white border border-black/[0.06] squircle-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse" data-testid="poshan-table">
                <thead>
                  <tr className="bg-[#F5F5F7] border-b border-black/[0.06] text-xs font-semibold text-slate-600">
                    <th className="py-3.5 px-4">Child / बच्चा</th>
                    <th className="py-3.5 px-4">Mother / माँ</th>
                    <th className="py-3.5 px-4">Age Group</th>
                    <th className="py-3.5 px-4 text-right">Weight / वजन</th>
                    <th className="py-3.5 px-4 text-right">Height / कद</th>
                    <th className="py-3.5 px-4">Ration / राशन</th>
                    <th className="py-3.5 px-4">WHO Check</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05] text-sm">
                  {filteredVisits.map((visit) => (
                    <tr key={visit.id} className="hover:bg-[#FAFAFA] transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{visit.child_name}</div>
                        <div className="text-xs text-slate-400 font-mono tabular-nums">
                          {formatTimeShort(visit.confirmedAt)}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700">
                        {visit.mother_name || '—'}
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums text-xs text-slate-700">
                        {formatAgeGroupLabel(visit.age_group)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                        {visit.weight_kg !== null ? `${visit.weight_kg.toFixed(2).replace(/\.00$/, '')} kg` : '—'}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                        {visit.height_cm !== null ? `${visit.height_cm} cm` : '—'}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-teal-50 text-teal-800 font-semibold text-xs">
                          {visit.ration_given}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs">
                        {visit.guardrailNotes.length > 0 ? (
                          <span className="inline-flex items-center gap-1 font-medium text-amber-800">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            Flagged
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            Verified
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleCopyRow(visit)}
                            aria-label={`Copy ${visit.child_name} row`}
                            className="min-h-[40px] min-w-[40px] rounded-lg text-slate-500 hover:text-teal-800 hover:bg-teal-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                          >
                            {copiedRowId === visit.id ? (
                              <Check className="w-4 h-4 text-teal-700" aria-hidden="true" />
                            ) : (
                              <Copy className="w-4 h-4" aria-hidden="true" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteVisit(visit.id)}
                            aria-label={`Delete ${visit.child_name} visit`}
                            className="min-h-[40px] min-w-[40px] rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Poshan Tracker Register Cards (below md:) */}
          <div className="md:hidden space-y-3" data-testid="poshan-mobile-list">
            {filteredVisits.map((visit) => (
              <article
                key={visit.id}
                className="bg-white border border-black/[0.06] squircle-card p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-base font-bold text-slate-900 truncate">{visit.child_name}</h2>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">
                      Maa: {visit.mother_name || '—'} · {formatAgeGroupLabel(visit.age_group)} ·{' '}
                      {formatTimeShort(visit.confirmedAt)}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                      visit.guardrailNotes.length > 0
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                    }`}
                  >
                    {visit.guardrailNotes.length > 0 ? (
                      <>
                        <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                        Flagged
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                        Verified
                      </>
                    )}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 p-3 bg-[#F5F5F7] rounded-xl text-xs">
                  <div>
                    <span className="text-slate-500 block">Weight / वजन</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 text-sm">
                      {visit.weight_kg !== null ? `${visit.weight_kg} kg` : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Height / कद</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 text-sm">
                      {visit.height_cm !== null ? `${visit.height_cm} cm` : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Ration / राशन</span>
                    <span className="font-semibold text-teal-800 text-sm">
                      {visit.ration_given}
                    </span>
                  </div>
                </div>

                {visit.guardrailNotes.length > 0 && (
                  <div className="flex items-start gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
                    <span>{visit.guardrailNotes.join(' · ')}</span>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleCopyRow(visit)}
                    aria-label={`Copy ${visit.child_name} visit`}
                    className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-semibold inline-flex items-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    {copiedRowId === visit.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-teal-700" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        1-Tap Copy
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteVisit(visit.id)}
                    aria-label={`Delete ${visit.child_name} visit`}
                    className="min-h-[40px] min-w-[40px] rounded-xl text-slate-400 hover:text-red-700 hover:bg-red-50 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
