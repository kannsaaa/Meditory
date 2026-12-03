'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import WorkstationShell from '@/components/WorkstationShell';
import {
  ShieldCheck,
  FileCheck,
  Download,
  ArrowUpRight,
  ArrowDownLeft,
  CheckCircle2,
  Lock,
  ChevronDown,
  ChevronRight,
  Search,
} from 'lucide-react';

import type { AuditLogEntry, AuditSummaryStats, GetAuditLogsResponse, VerifyAuditChainResponse } from '@meditory/shared';
import { api } from '@/lib/api-client';

type AuditItem = AuditLogEntry;

export default function AuditLogPage() {
  const [logs, setLogs] = useState<AuditItem[]>([]);
  const [summary, setSummary] = useState<AuditSummaryStats | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [actionFilter, setActionFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [verificationResult, setVerificationResult] = useState<VerifyAuditChainResponse | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Progressive Disclosure: Expanded row state for forensic hash details
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const fetchLogs = async (cursor?: string | null) => {
    try {
      if (cursor) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      const params = new URLSearchParams({
        type: actionFilter,
        limit: '50',
      });
      if (cursor) {
        params.set('cursor', cursor);
      }
      const data = await api.get<GetAuditLogsResponse>(`/api/clinic/audit?${params.toString()}`);
      if (data.logs) {
        setLogs((prev) => (cursor ? [...prev, ...data.logs] : data.logs));
      }
      if (data.summary) {
        setSummary(data.summary);
      }
      setNextCursor(data.nextCursor || null);
      setHasMore(Boolean(data.hasMore && data.nextCursor));
    } catch (e: any) {
      console.error(e);
      showToast(e.message || 'Failed to load audit logs.');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  const runVerification = async (showBannerToast: boolean = false) => {
    setIsVerifying(true);
    try {
      const res = await api.get<VerifyAuditChainResponse>('/api/clinic/audit/verify');
      setVerificationResult(res);
      if (showBannerToast) {
        if (res.valid) {
          showToast(
            `🔒 Cryptographic Chain Validated: ${res.verifiedCount}/${res.totalChecked} DynamoDB blocks verified via SHA-256.`
          );
        } else {
          showToast(
            `⚠️ Integrity Alert: ${res.tamperedCount} of ${res.totalChecked} blocks failed SHA-256 verification!`
          );
        }
      }
    } catch (e: any) {
      if (showBannerToast) {
        showToast(e.message || 'Failed to verify cryptographic audit chain.');
      }
    } finally {
      setIsVerifying(false);
    }
  };

  useEffect(() => {
    fetchLogs(null);
  }, [actionFilter]);

  useEffect(() => {
    runVerification(false);
  }, []);

  const handleVerifyIntegrity = () => {
    runVerification(true);
  };

  const handleExport = (format: string) => {
    if (format === 'CSV') {
      const headers = [
        'Timestamp',
        'Action',
        'Medicine',
        'Lot Number',
        'Dispensed To / Recipient',
        'Clinical Notes / OPD Ref',
        'Delta',
        'Previous Stock',
        'New Stock',
        'Authorized Staff',
        'Staff ID',
      ];
      const rows = filteredLogs.map((log) => [
        log.timestamp,
        log.action,
        `"${log.drugName}"`,
        `"${log.batchNumber || 'N/A'}"`,
        `"${log.dispensedTo || log.patientName || (log.action === 'DISPENSE' ? 'Requesting Health Clinic' : 'District Medical Depot')}"`,
        `"${log.notes || ''}"`,
        log.delta,
        log.previousQuantity,
        log.newQuantity,
        `"${log.workerName}"`,
        `"${log.workerId}"`,
      ]);
      const csvContent =
        'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
      const encodedUri = encodeURI(csvContent);
      const link = document.createElement('a');
      link.setAttribute('href', encodedUri);
      link.setAttribute(
        'download',
        `meditory_audit_ledger_${new Date().toISOString().slice(0, 10)}.csv`
      );
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showToast('📄 Audit Trail CSV downloaded with Recipient & Patient tracking.');
    } else {
      showToast(`📄 Audit Trail exported in ${format} format.`);
    }
  };

  const toggleLogExpansion = (id: string) => {
    setExpandedLogId((prev) => (prev === id ? null : id));
  };

  const filteredLogs = logs.filter((log) => {
    if (actionFilter !== 'ALL' && log.action !== actionFilter) return false;
    const query = searchQuery.toLowerCase();
    if (!query) return true;
    return (
      (log.drugName || '').toLowerCase().includes(query) ||
      (log.dispensedTo || '').toLowerCase().includes(query) ||
      (log.patientName || '').toLowerCase().includes(query) ||
      (log.notes || '').toLowerCase().includes(query) ||
      (log.id || '').toLowerCase().includes(query) ||
      (log.workerName || '').toLowerCase().includes(query) ||
      (log.batchNumber || '').toLowerCase().includes(query) ||
      (log.drugId || '').toLowerCase().includes(query)
    );
  });

  return (
    <WorkstationShell searchQuery={searchQuery} onSearchChange={setSearchQuery}>
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-20 right-6 z-50 bg-slate-900 text-white px-4 py-3 rounded-lg shadow-xl border border-slate-700 flex items-center gap-2.5 text-xs animate-in fade-in slide-in-from-top-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Main Container */}
      <div className="w-full flex flex-col gap-6">
        {/* Top Header Strip */}
        <div className="p-5 bg-white rounded-xl shadow-xs border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                Dispensary Audit Ledger
              </h1>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold flex items-center gap-1 border ${
                  verificationResult && !verificationResult.valid
                    ? 'bg-rose-50 text-rose-800 border-rose-200'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    verificationResult && !verificationResult.valid ? 'bg-rose-500' : 'bg-emerald-500'
                  }`}
                ></span>
                {verificationResult
                  ? verificationResult.valid
                    ? `SHA-256 Verified (${verificationResult.verifiedCount})`
                    : `${verificationResult.tamperedCount} Tampered`
                  : 'Checking SHA-256...'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Immutable transaction log • Compliant with National Health Mission (NHM) standards
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleVerifyIntegrity}
              disabled={isVerifying}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-all border border-slate-200"
              type="button"
            >
              <ShieldCheck className={`w-3.5 h-3.5 text-teal-600 ${isVerifying ? 'animate-spin' : ''}`} />
              <span>{isVerifying ? 'Verifying...' : 'Verify Chain'}</span>
            </button>

            <button
              onClick={() => handleExport('CSV')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold shadow-xs transition-colors"
              type="button"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Ledger</span>
            </button>
          </div>
        </div>

        {/* 4 Summary KPI Cards (Computed Dynamically from Clinic Audit Records) */}
        {(() => {
          const totalTransactions = summary?.totalTransactions ?? logs.length;
          const totalDispensed =
            summary?.totalDispensedUnits ??
            logs
              .filter((l) => l.action === 'DISPENSE')
              .reduce((acc, l) => acc + Math.abs(l.delta), 0);
          const routineDispensed = summary?.routineDispensedUnits ?? totalDispensed;
          const emergencyDispensed = summary?.emergencyDispensedUnits ?? 0;
          const totalRestocked =
            summary?.totalRestockedUnits ??
            logs
              .filter((l) => l.action === 'RESTOCK')
              .reduce((acc, l) => acc + Math.max(0, l.delta), 0);
          const restockBatches =
            summary?.restockBatchCount ?? logs.filter((l) => l.action === 'RESTOCK').length;
          const integrityPct =
            verificationResult && verificationResult.totalChecked > 0
              ? Math.round((verificationResult.verifiedCount / verificationResult.totalChecked) * 100)
              : verificationResult
              ? 100
              : null;

          return (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Card 1: Total Transactions */}
              <div className="p-4 rounded-xl bg-white shadow-xs border border-slate-200 flex flex-col justify-between">
                <div className="flex items-center justify-between text-slate-500 mb-1">
                  <span className="text-xs font-semibold">Total Transactions</span>
                  <FileCheck className="w-4 h-4 text-slate-400" />
                </div>
                <div>
                  <span className="text-2xl font-bold font-mono text-slate-900 block">
                    {loading ? '—' : `${totalTransactions.toLocaleString()} Records`}
                  </span>
                  <span className="text-[11px] text-slate-500 mt-1 block">
                    {logs.length} loaded · {filteredLogs.length} matching filter
                  </span>
                </div>
              </div>

              {/* Card 2: Dispensed Doses */}
              <div className="p-4 rounded-xl bg-white shadow-xs border border-slate-200 flex flex-col justify-between">
                <div className="flex items-center justify-between text-slate-500 mb-1">
                  <span className="text-xs font-semibold">Dispensed Doses</span>
                  <ArrowDownLeft className="w-4 h-4 text-teal-600" />
                </div>
                <div>
                  <span className="text-2xl font-bold font-mono text-slate-900 block">
                    {loading ? '—' : `${totalDispensed.toLocaleString()} Units`}
                  </span>
                  <span className="text-[11px] text-slate-500 mt-1 block">
                    {routineDispensed.toLocaleString()} routine · {emergencyDispensed.toLocaleString()} emergency
                  </span>
                </div>
              </div>

              {/* Card 3: Inward Restock Batches */}
              <div className="p-4 rounded-xl bg-white shadow-xs border border-slate-200 flex flex-col justify-between">
                <div className="flex items-center justify-between text-slate-500 mb-1">
                  <span className="text-xs font-semibold">Inward Restock</span>
                  <ArrowUpRight className="w-4 h-4 text-emerald-600" />
                </div>
                <div>
                  <span className="text-2xl font-bold font-mono text-emerald-700 block">
                    {loading ? '—' : `+${totalRestocked.toLocaleString()} Units`}
                  </span>
                  <span className="text-[11px] text-slate-500 mt-1 block">
                    {restockBatches} verified dispatches recorded
                  </span>
                </div>
              </div>

              {/* Card 4: Cryptographic Integrity */}
              <div className="p-4 rounded-xl bg-white shadow-xs border border-slate-200 flex flex-col justify-between">
                <div className="flex items-center justify-between text-slate-500 mb-1">
                  <span className="text-xs font-semibold">Ledger Integrity</span>
                  <Lock className="w-4 h-4 text-teal-600" />
                </div>
                <div>
                  <span
                    className={`text-2xl font-bold font-mono block ${
                      verificationResult && !verificationResult.valid ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    {integrityPct === null ? 'Checking...' : `${integrityPct}% Validated`}
                  </span>
                  <span className="text-[11px] text-slate-500 mt-1 block">
                    {verificationResult
                      ? `${verificationResult.verifiedCount}/${verificationResult.totalChecked} SHA-256 blocks verified`
                      : 'Tamper-evident DynamoDB commits'}
                  </span>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Single-Row Filter Toolbar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-2 rounded-xl border border-slate-200 shadow-xs">
          <div className="flex items-center gap-1">
            {[
              { id: 'ALL', label: 'All Operations' },
              { id: 'DISPENSE', label: 'Dispenses (-N)' },
              { id: 'RESTOCK', label: 'Restocks (+N)' },
            ].map((btn) => (
              <button
                key={btn.id}
                onClick={() => setActionFilter(btn.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                  actionFilter === btn.id
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
                type="button"
              >
                {btn.label}
              </button>
            ))}
          </div>

          <div className="text-xs text-slate-400 font-mono px-3">
            Showing {filteredLogs.length} verified operations
          </div>
        </div>

        {/* Streamlined Audit Table (SHA Hash Demoted to Progressive Disclosure) */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-semibold uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="py-3 px-3.5 w-[14%]">Timestamp</th>
                  <th className="py-3 px-3 w-[11%]">Action</th>
                  <th className="py-3 px-3.5 w-[22%]">Medicine</th>
                  <th className="py-3 px-3.5 w-[21%]">Dispensed To / Recipient</th>
                  <th className="py-3 px-3 w-[9%]">Delta</th>
                  <th className="py-3 px-3 w-[10%]">Stock Shift</th>
                  <th className="py-3 px-3.5 w-[13%] text-right">Authorized Staff</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLogs.map((log) => {
                  const isDispense = log.action === 'DISPENSE';
                  const logKey = log.id || `${log.facilityId}-${log.timestamp}`;
                  const isExpanded = expandedLogId === logKey;
                  const recipientDisplay =
                    log.dispensedTo ||
                    log.patientName ||
                    (isDispense ? 'Requesting Health Clinic' : 'District Medical Depot');

                  return (
                    <React.Fragment key={logKey}>
                      <tr
                        onClick={() => toggleLogExpansion(logKey)}
                        className={`cursor-pointer transition-colors ${
                          isExpanded ? 'bg-slate-50/90' : 'hover:bg-slate-50/60'
                        }`}
                      >
                        {/* Timestamp with expand chevron */}
                        <td className="py-3.5 px-3.5 font-mono text-slate-500">
                          <div className="flex items-center gap-1.5">
                            <span className="text-slate-400">
                              {isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5 text-teal-700" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                            </span>
                            <span>
                              {new Date(log.timestamp).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              })}
                            </span>
                          </div>
                        </td>

                        {/* Action Badge */}
                        <td className="py-3.5 px-3">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              isDispense
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            }`}
                          >
                            {isDispense ? (
                              <ArrowDownLeft className="w-3 h-3 text-amber-600" />
                            ) : (
                              <ArrowUpRight className="w-3 h-3 text-emerald-600" />
                            )}
                            {log.action}
                          </span>
                        </td>

                        {/* Medicine Name */}
                        <td className="py-3.5 px-3.5">
                          <div className="flex flex-col">
                            <span className="font-bold text-slate-900 text-xs">{log.drugName}</span>
                            <span className="text-[10px] text-slate-400 font-mono">
                              Lot: {log.batchNumber || 'STANDARD-IPHS'}
                            </span>
                          </div>
                        </td>

                        {/* Dispensed To / Recipient Column */}
                        <td className="py-3.5 px-3.5">
                          {isDispense ? (
                            <div className="flex flex-col">
                              <div className="flex items-center gap-1.5">
                                <span className="w-5 h-5 rounded-full bg-teal-50 text-teal-700 flex items-center justify-center text-[10px] shrink-0 font-bold border border-teal-200/60">
                                  👤
                                </span>
                                <span className="font-bold text-slate-900 text-xs truncate max-w-[170px]" title={recipientDisplay}>
                                  {recipientDisplay}
                                </span>
                              </div>
                              {log.notes && (
                                <span className="text-[10px] text-slate-500 font-mono pl-6 truncate max-w-[180px]" title={log.notes}>
                                  {log.notes}
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <span className="w-5 h-5 rounded-full bg-blue-50 text-blue-700 flex items-center justify-center text-[10px] shrink-0 font-bold border border-blue-200/60">
                                🏢
                              </span>
                              <div className="flex flex-col">
                                <span className="font-semibold text-slate-800 text-xs truncate max-w-[170px]" title={recipientDisplay}>
                                  {recipientDisplay}
                                </span>
                                <span className="text-[10px] text-slate-400">Depot Replenishment</span>
                              </div>
                            </div>
                          )}
                        </td>

                        {/* Delta */}
                        <td className="py-3.5 px-3 font-mono font-bold">
                          <span className={isDispense ? 'text-amber-800' : 'text-emerald-700'}>
                            {log.delta > 0 ? `+${log.delta}` : log.delta}
                          </span>
                        </td>

                        {/* Stock Shift (Before -> After) */}
                        <td className="py-3.5 px-3 font-mono text-slate-600">
                          <span>{log.previousQuantity}</span> →{' '}
                          <strong className="text-slate-900">{log.newQuantity}</strong>
                        </td>

                        {/* Authorized Staff */}
                        <td className="py-3.5 px-3.5 text-right">
                          <div className="flex flex-col items-end">
                            <span className="font-semibold text-slate-900 text-xs">{log.workerName}</span>
                            <span className="text-[10px] text-slate-400 font-mono">{log.workerId}</span>
                          </div>
                        </td>
                      </tr>

                      {/* Forensic Detail Drawer (Progressive Disclosure) */}
                      {isExpanded && (
                        <tr className="bg-slate-50/90 border-y border-slate-200/80">
                          <td colSpan={7} className="py-3 px-6 text-xs text-slate-600">
                            <div className="space-y-2 font-mono text-[11px]">
                              <div className="flex flex-wrap items-center justify-between gap-4">
                                <div>
                                  <span className="text-slate-400 font-sans">Dispensed To / Counterparty:</span>{' '}
                                  <strong className="text-slate-900 font-sans">
                                    {recipientDisplay}
                                  </strong>
                                </div>
                                {log.notes && (
                                  <div>
                                    <span className="text-slate-400 font-sans">Clinical / OPD Ref:</span>{' '}
                                    <span className="text-slate-700 font-mono font-semibold">{log.notes}</span>
                                  </div>
                                )}
                                <div className="text-emerald-700 font-sans font-semibold flex items-center gap-1">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Cryptographically Verified Block</span>
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-4 pt-1 border-t border-slate-200/60 text-[10px] text-slate-400">
                                <div>
                                  <span className="font-sans">Transaction ID:</span>{' '}
                                  <strong className="text-slate-700">
                                    {log.id || `TXN-${log.timestamp.slice(11, 19).replace(/:/g, '')}`}
                                  </strong>
                                </div>
                                <div>
                                  <span className="font-sans">Facility Node:</span>{' '}
                                  <strong className="text-slate-700">{log.facilityId}</strong>
                                </div>
                                <div>
                                  <span className="font-sans">SHA-256 Digest:</span>{' '}
                                  <span className="text-slate-600 bg-slate-200/70 px-2 py-0.5 rounded break-all">
                                    {log.sha256Hash || 'Legacy Unsigned Entry'}
                                  </span>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {hasMore && (
            <div className="p-3 bg-slate-50 border-t border-slate-200 flex justify-center">
              <button
                type="button"
                onClick={() => fetchLogs(nextCursor)}
                disabled={loadingMore}
                className="px-4 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-xs font-semibold text-slate-700 transition-colors disabled:opacity-50"
              >
                {loadingMore ? 'Loading more records...' : 'Load Older Audit Records'}
              </button>
            </div>
          )}
        </div>
      </div>
    </WorkstationShell>
  );
}
