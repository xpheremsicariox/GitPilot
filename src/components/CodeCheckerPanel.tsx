import React, { useMemo, useState } from 'react';
import {
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Info,
  ArrowRight,
  Wand2,
  Undo2,
  Loader2,
  Lightbulb,
} from 'lucide-react';
import type { CodeCheckReport } from '../types/builder';
import { getCodeContentSignature, runLocalCodeCheck } from '../lib/codeChecker';
import { aiCodeCheckRequest } from '../lib/githubApi';

interface CodeCheckerPanelProps {
  filePath: string;
  content: string;
  externalAiReport?: CodeCheckReport | null;
  onAiReportChange?: (report: CodeCheckReport) => void;
  onApplyFix: (fixedCode: string) => void;
  onUndoFix?: () => void;
  canUndo?: boolean;
}

export function CodeCheckerPanel({
  filePath,
  content,
  externalAiReport,
  onAiReportChange,
  onApplyFix,
  onUndoFix,
  canUndo = false,
}: CodeCheckerPanelProps) {
  const [aiReport, setAiReport] = useState<CodeCheckReport | null>(null);
  const [aiScannedSignature, setAiScannedSignature] = useState<string>('');
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanErrorIsStatic, setScanErrorIsStatic] = useState(false);

  const localReport = useMemo(() => runLocalCodeCheck(filePath, content), [filePath, content]);
  const currentSignature = getCodeContentSignature(filePath, content);
  const internalActiveReport = aiReport && aiScannedSignature === currentSignature ? aiReport : null;
  const activeAiReport = externalAiReport !== undefined ? externalAiReport : internalActiveReport;
  const displayReport = activeAiReport ?? localReport;

  const errorCount = displayReport.issues.filter((i) => i.severity === 'error').length;
  const warnCount = displayReport.issues.filter((i) => i.severity === 'warning').length;
  const hasApplicableFix =
    Boolean(activeAiReport?.fixedCode) && activeAiReport?.fixedCode !== content;

  const handleDeepScan = async () => {
    setScanError(null);
    setScanErrorIsStatic(false);
    if (!content.trim()) {
      setScanError('Add some code or text before running AI Deep Scan.');
      return;
    }

    setIsScanning(true);
    try {
      const result = await aiCodeCheckRequest(filePath, content);
      if (!result.ok || !result.report) {
        setScanErrorIsStatic(Boolean(result.isStaticHost));
        setScanError(result.error || 'AI Deep Scan could not complete.');
        return;
      }
      if (onAiReportChange) {
        onAiReportChange(result.report);
      } else {
        setAiReport(result.report);
        setAiScannedSignature(currentSignature);
      }
    } catch {
      setScanError('Network error while contacting AI Deep Scan.');
    } finally {
      setIsScanning(false);
    }
  };

  return (
    <div className="pt-3 border-t border-slate-800 space-y-3">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-slate-100">Code Checker</span>
            <span className="text-slate-600">·</span>
            <span className="font-mono text-sky-300">{displayReport.language}</span>
            <span className="text-slate-600">·</span>
            <span className="text-slate-400">
              {displayReport.source === 'ai' ? 'AI Deep Scan' : 'Instant Local Check'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums">
            <span className={errorCount > 0 ? 'text-red-400' : 'text-emerald-400'}>
              {errorCount} {errorCount === 1 ? 'error' : 'errors'}
            </span>
            <span className={warnCount > 0 ? 'text-amber-400' : 'text-slate-500'}>
              {warnCount} {warnCount === 1 ? 'warning' : 'warnings'}
            </span>
            <span className={displayReport.alternatives.length > 0 ? 'text-sky-400' : 'text-slate-500'}>
              {displayReport.alternatives.length}{' '}
              {displayReport.alternatives.length === 1 ? 'alternative' : 'alternatives'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canUndo && onUndoFix && (
            <button
              type="button"
              onClick={onUndoFix}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 text-xs font-medium text-amber-300 bg-[#0B111B] border border-slate-700 rounded-md hover:border-amber-400/60 transition-colors whitespace-nowrap"
            >
              <Undo2 className="w-3.5 h-3.5" />
              Undo Fix
            </button>
          )}

          {hasApplicableFix && activeAiReport?.fixedCode && (
            <button
              type="button"
              onClick={() => onApplyFix(activeAiReport.fixedCode!)}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 text-xs font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-md hover:bg-emerald-500/20 transition-colors whitespace-nowrap"
            >
              <Wand2 className="w-3.5 h-3.5" />
              Apply Suggested Fix
            </button>
          )}

          <button
            type="button"
            disabled={isScanning}
            onClick={handleDeepScan}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 text-xs font-medium text-sky-300 bg-sky-500/10 border border-sky-500/30 rounded-md hover:bg-sky-500/20 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            {isScanning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            {isScanning ? 'Scanning...' : activeAiReport ? 'Re-run AI Scan' : 'AI Deep Scan'}
          </button>
        </div>
      </div>

      {/* Summary Banner */}
      <div className="text-xs text-slate-300 leading-relaxed flex items-start gap-2 pt-2 border-t border-slate-800/80">
        {errorCount > 0 ? (
          <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
        ) : warnCount > 0 ? (
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        ) : (
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        )}
        <span>{displayReport.summary}</span>
      </div>

      {scanError && (
        <div
          className={`p-2.5 rounded-md border text-xs flex items-start gap-2 ${
            scanErrorIsStatic
              ? 'bg-sky-500/10 border-sky-500/30 text-sky-200'
              : 'bg-red-500/10 border-red-500/30 text-red-300'
          }`}
        >
          {scanErrorIsStatic ? (
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-sky-400" />
          ) : (
            <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{scanError}</span>
        </div>
      )}

      {/* Issues List */}
      {displayReport.issues.length > 0 && (
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Issues Found
          </div>
          <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-md bg-[#090E17]">
            {displayReport.issues.map((issue, idx) => {
              const labelClass =
                issue.severity === 'error'
                  ? 'text-red-400'
                  : issue.severity === 'warning'
                  ? 'text-amber-400'
                  : 'text-sky-400';

              return (
                <div key={`${issue.title}-${idx}`} className="p-3 space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    {issue.severity === 'error' && (
                      <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                    )}
                    {issue.severity === 'warning' && (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    )}
                    {issue.severity === 'info' && (
                      <Info className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    )}
                    <span className={`font-semibold uppercase text-[11px] ${labelClass}`}>
                      {issue.severity === 'info' ? 'Tip' : issue.severity}
                    </span>
                    {issue.line && (
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        Line {issue.line}
                      </span>
                    )}
                    <span className="font-medium text-slate-100">{issue.title}</span>
                  </div>
                  <p className="text-slate-300 leading-relaxed pl-5">{issue.detail}</p>
                  {issue.fixHint && (
                    <p className="text-slate-400 text-[11px] pl-5">
                      <span className="text-emerald-400 font-medium">Fix: </span>
                      {issue.fixHint}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Better Alternatives List */}
      {displayReport.alternatives.length > 0 && (
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Lightbulb className="w-3.5 h-3.5 text-amber-400" />
            Better Alternatives
          </div>
          <div className="divide-y divide-slate-800/80 border border-slate-800 rounded-md bg-[#090E17]">
            {displayReport.alternatives.map((alt, idx) => (
              <div key={`${alt.current}-${idx}`} className="p-3 space-y-1 text-xs">
                <div className="flex flex-wrap items-center gap-1.5 font-mono">
                  <span className="text-slate-400 line-through">{alt.current}</span>
                  <ArrowRight className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="text-emerald-300 font-semibold">{alt.suggested}</span>
                </div>
                <p className="text-slate-300 leading-relaxed">{alt.why}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
