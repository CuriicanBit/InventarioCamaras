import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  AlertCircle,
  RefreshCw,
  Wrench,
  CheckCircle2,
  Database,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Server,
  Cable,
  Camera,
} from 'lucide-react';
import {
  scanDatabaseIntegrity,
  repairIntegrityIssues,
  IntegrityAuditSummary,
  IntegrityIssue,
} from '../utils/dataIntegrity';

interface DataIntegrityViewProps {
  onRepaired?: () => void;
}

export const DataIntegrityView: React.FC<DataIntegrityViewProps> = ({ onRepaired }) => {
  const [summary, setSummary] = useState<IntegrityAuditSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [repairingId, setRepairingId] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [expandedIssueIds, setExpandedIssueIds] = useState<Record<string, boolean>>({});
  const [repairReport, setRepairReport] = useState<{
    repairedCount: number;
    actions: string[];
    errors: string[];
  } | null>(null);

  const runScan = useCallback(async () => {
    try {
      setLoading(true);
      setScanError(null);
      const res = await scanDatabaseIntegrity();
      setSummary(res);
    } catch (err: any) {
      console.error('Error scanning database integrity:', err);
      setScanError(err?.message || 'No se pudo completar la auditoría de base de datos.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    runScan();
  }, [runScan]);

  const toggleExpand = (id: string) => {
    setExpandedIssueIds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const handleRepairSingle = async (issue: IntegrityIssue) => {
    try {
      setRepairingId(issue.id);
      setRepairReport(null);
      const result = await repairIntegrityIssues([issue]);
      setRepairReport(result);
      await runScan();
      onRepaired?.();
    } catch (err: any) {
      setScanError(err?.message || 'Error al reparar inconsistencia.');
    } finally {
      setRepairingId(null);
    }
  };

  const handleRepairAll = async () => {
    if (!summary || summary.issues.length === 0) return;
    try {
      setRepairingId('__all__');
      setRepairReport(null);
      const result = await repairIntegrityIssues(summary.issues);
      setRepairReport(result);
      await runScan();
      onRepaired?.();
    } catch (err: any) {
      setScanError(err?.message || 'Error durante la reparación masiva.');
    } finally {
      setRepairingId(null);
    }
  };

  const isHealthy = summary && summary.totalIssuesCount === 0;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6 font-sans">
      {/* Top Breadcrumb Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between text-[11px] font-mono border-b border-slate-200 pb-2 text-slate-500 gap-2">
        <div className="flex items-center gap-2">
          <Database className="w-3.5 h-3.5 text-blue-600" />
          <span>Diagnóstico de Planta Física &gt; <strong className="text-slate-800">Auditoría y Reparación BD</strong></span>
        </div>
        {summary && (
          <div className="flex items-center gap-2">
            <span>Último escaneo: <strong>{new Date(summary.scannedAt).toLocaleTimeString()}</strong></span>
          </div>
        )}
      </div>

      {/* Main Header Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className={`p-3 rounded-xl border shrink-0 ${
            isHealthy
              ? 'bg-emerald-50 border-emerald-200 text-emerald-600'
              : 'bg-blue-50 border-blue-200 text-blue-600'
          }`}>
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold font-mono text-slate-900">
              Auditoría e Integridad de Base de Datos
            </h1>
            <p className="text-xs text-slate-600 mt-1 max-w-2xl leading-relaxed">
              Detecta y repara enlaces cross-connect huérfanos de switches retirados, conexiones lógicas bloqueadas, duplicados activos, enlaces troncales rotos y puertos faltantes en cualquier instancia.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={runScan}
            disabled={loading || repairingId !== null}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 shadow-2xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-blue-600' : ''}`} />
            <span>{loading ? 'Escaneando...' : 'Re-escanear BD'}</span>
          </button>

          {summary && summary.issues.length > 0 && (
            <button
              type="button"
              onClick={handleRepairAll}
              disabled={loading || repairingId !== null}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 shadow-xs"
            >
              <Wrench className={`w-3.5 h-3.5 ${repairingId === '__all__' ? 'animate-spin' : ''}`} />
              <span>
                {repairingId === '__all__'
                  ? 'Reparando...'
                  : `Reparar Todo (${summary.totalIssuesCount})`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Scan Error */}
      {scanError && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 flex items-center gap-2 font-medium">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{scanError}</span>
        </div>
      )}

      {/* Post-Repair Log */}
      {repairReport && (
        <div className={`p-4 rounded-xl border text-xs space-y-2 ${
          repairReport.errors.length > 0
            ? 'bg-amber-50 border-amber-300 text-amber-950'
            : 'bg-emerald-50 border-emerald-200 text-emerald-950'
        }`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold">
              <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                Reparación finalizada: {repairReport.repairedCount} registro(s) corregido(s)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setRepairReport(null)}
              className="text-[11px] font-mono underline hover:opacity-75 cursor-pointer"
            >
              Ocultar
            </button>
          </div>
          {repairReport.actions.length > 0 && (
            <ul className="list-disc pl-5 space-y-0.5 text-[11px] font-mono">
              {repairReport.actions.map((act, idx) => (
                <li key={idx}>{act}</li>
              ))}
            </ul>
          )}
          {repairReport.errors.length > 0 && (
            <div className="pt-1 border-t border-amber-200 text-red-700 font-mono text-[11px] space-y-0.5">
              {repairReport.errors.map((er, idx) => (
                <div key={idx}>• Error: {er}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* KPI Cards */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className={`p-4 rounded-xl border shadow-2xs ${
            summary.totalIssuesCount === 0
              ? 'bg-emerald-50/60 border-emerald-200'
              : 'bg-white border-slate-200'
          }`}>
            <span className="text-[10px] font-mono uppercase text-slate-500 font-bold">Estado General</span>
            <div className="mt-1 flex items-center gap-2">
              {summary.totalIssuesCount === 0 ? (
                <>
                  <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                  <span className="text-lg font-bold font-mono text-emerald-700">Saludable</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-5 h-5 text-amber-600" />
                  <span className="text-lg font-bold font-mono text-slate-900">
                    {summary.totalIssuesCount} anomalía(s)
                  </span>
                </>
              )}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {summary.criticalCount} crítica(s) · {summary.warningCount} advertencia(s)
            </p>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
            <span className="text-[10px] font-mono uppercase text-slate-500 font-bold flex items-center gap-1">
              <Server className="w-3 h-3 text-blue-600" /> Equipos y Puertos
            </span>
            <div className="text-xl font-bold font-mono text-slate-900 mt-1">
              {summary.equiposChecked}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {summary.tramosCrossChecked} cross-connects activos
            </p>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
            <span className="text-[10px] font-mono uppercase text-slate-500 font-bold flex items-center gap-1">
              <Camera className="w-3 h-3 text-purple-600" /> Cámaras y Puntos
            </span>
            <div className="text-xl font-bold font-mono text-slate-900 mt-1">
              {summary.camarasChecked + summary.puntosChecked}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {summary.camarasChecked} cámaras · {summary.puntosChecked} puntos de red
            </p>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
            <span className="text-[10px] font-mono uppercase text-slate-500 font-bold flex items-center gap-1">
              <Cable className="w-3 h-3 text-emerald-600" /> Enlaces Lógicos
            </span>
            <div className="text-xl font-bold font-mono text-slate-900 mt-1">
              {summary.conexionesChecked}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {summary.tramosHorizChecked} tramos horizontales activos
            </p>
          </div>
        </div>
      )}

      {/* Loading State */}
      {loading && !summary && (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-slate-500 font-mono text-xs">
          <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <span>Analizando integridad referencial entre equipos, puertos, rosetas y conexiones...</span>
        </div>
      )}

      {/* Healthy State */}
      {summary && summary.issues.length === 0 && !loading && (
        <div className="bg-white border border-emerald-200 rounded-xl p-10 text-center space-y-3 shadow-2xs">
          <div className="w-14 h-14 bg-emerald-50 border border-emerald-200 text-emerald-600 rounded-full flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <h2 className="text-base font-bold font-mono text-slate-900">
            Base de datos 100% consistente
          </h2>
          <p className="text-xs text-slate-600 max-w-lg mx-auto leading-relaxed">
            No se encontraron enlaces cross-connect huérfanos, conexiones lógicas bloqueadas, tramos duplicados ni referencias a switches retirados o en bodega.
          </p>
        </div>
      )}

      {/* Issues List */}
      {summary && summary.issues.length > 0 && (
        <div className="space-y-3.5">
          {summary.issues.map((issue) => {
            const isExpanded = Boolean(expandedIssueIds[issue.id]);
            const isCritical = issue.severity === 'critico';
            const isBusy = repairingId === issue.id || repairingId === '__all__';

            return (
              <div
                key={issue.id}
                className={`bg-white rounded-xl border shadow-2xs overflow-hidden ${
                  isCritical ? 'border-red-200' : 'border-amber-200'
                }`}
              >
                <div className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase border ${
                          isCritical
                            ? 'bg-red-50 text-red-700 border-red-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {isCritical ? 'Crítico' : 'Advertencia'}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-slate-100 text-slate-700 border border-slate-200">
                        {issue.table}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-50 text-blue-700 border border-blue-200">
                        {issue.count} registro(s)
                      </span>
                    </div>

                    <h3 className="text-sm font-bold text-slate-900 font-mono">
                      {issue.title}
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {issue.description}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleExpand(issue.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-lg text-xs font-medium cursor-pointer transition-colors"
                    >
                      <span>{isExpanded ? 'Ocultar detalle' : 'Ver detalle'}</span>
                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleRepairSingle(issue)}
                      disabled={isBusy || loading}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold cursor-pointer transition-colors disabled:opacity-50 shadow-2xs"
                    >
                      <Wrench className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                      <span>{isBusy ? 'Reparando...' : issue.repairLabel}</span>
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="border-t border-slate-100 bg-slate-50/70 px-4 sm:px-5 py-3 max-h-64 overflow-y-auto">
                    <div className="space-y-1.5 font-mono text-[11px]">
                      {issue.items.map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 bg-white px-3 py-2 rounded border border-slate-200/80"
                        >
                          <span className="font-bold text-slate-800">{item.label}</span>
                          <span className="text-slate-500 font-sans text-[11px]">{item.detail}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
