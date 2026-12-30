import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Terminal,
  X,
} from "lucide-react";
import { exportDiagnosticLogs, getAppLogs } from "../lib/tauriApi";
import type { LogEntry } from "../types/cobalt";

interface ErrorLogPanelProps {
  message: string;
  onDismiss?: () => void;
  onOpenLogs?: () => void;
}

export function ErrorLogPanel({
  message,
  onDismiss,
  onOpenLogs,
}: ErrorLogPanelProps) {
  const [recentLogs, setRecentLogs] = useState<LogEntry[]>([]);
  const [showLog, setShowLog] = useState(true);
  const [copied, setCopied] = useState(false);
  const [exportedPath, setExportedPath] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getAppLogs(6)
      .then((entries) => {
        if (!active) return;
        const errorsFirst = entries.filter(
          (e) => e.level === "ERROR" || e.level === "WARN"
        );
        setRecentLogs(
          errorsFirst.length > 0 ? errorsFirst.slice(0, 3) : entries.slice(0, 2)
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [message]);

  const formatForClipboard = () => {
    const lines = [`ERRO: ${message}`];
    if (recentLogs.length > 0) {
      lines.push("--- LOGS TÉCNICOS RECENTES ---");
      for (const l of recentLogs) {
        lines.push(`[${l.timestamp}] [${l.level}] [${l.module}] ${l.message}`);
        if (l.details) lines.push(`  Detalhes: ${l.details}`);
      }
    }
    return lines.join("\n");
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formatForClipboard());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleExport = async () => {
    try {
      const saved = await exportDiagnosticLogs();
      if (saved) setExportedPath(saved);
    } catch {
      // ignore export cancel
    }
  };

  return (
    <div className="rounded-2xl border border-[#EF4444]/45 bg-[#EF4444]/10 p-3.5 text-xs">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F87171]" />
          <div className="min-w-0">
            <p className="font-semibold text-[#FECACA]">
              Motivo do erro
            </p>
            <p className="mt-0.5 break-words text-[#FCA5A5]">{message}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-lg border border-[#EF4444]/35 bg-[#090B10]/70 px-2 py-1 text-[11px] font-medium text-[#FCA5A5] hover:border-[#F87171] hover:text-white"
          >
            {copied ? (
              <Check className="h-3 w-3 text-[#34D399]" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            <span>{copied ? "Copiado" : "Copiar Log"}</span>
          </button>

          <button
            onClick={handleExport}
            className="inline-flex items-center gap-1 rounded-lg border border-[#EF4444]/35 bg-[#090B10]/70 px-2 py-1 text-[11px] font-medium text-[#FCA5A5] hover:border-[#F87171] hover:text-white"
          >
            <Download className="h-3 w-3" />
            <span>Exportar .txt</span>
          </button>

          {onOpenLogs && (
            <button
              onClick={onOpenLogs}
              className="inline-flex items-center gap-1 rounded-lg border border-[#2563EB]/50 bg-[#2563EB]/20 px-2 py-1 text-[11px] font-medium text-[#93C5FD] hover:bg-[#2563EB]/30"
            >
              <Terminal className="h-3 w-3" />
              <span>Histórico</span>
            </button>
          )}

          {recentLogs.length > 0 && (
            <button
              onClick={() => setShowLog((v) => !v)}
              title={showLog ? "Ocultar log técnico" : "Mostrar log técnico"}
              className="rounded-lg p-1 text-[#FCA5A5] hover:bg-[#090B10]/60"
            >
              {showLog ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          {onDismiss && (
            <button
              onClick={onDismiss}
              className="rounded-lg p-1 text-[#FCA5A5] hover:bg-[#090B10]/60 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {exportedPath && (
        <p className="font-mono-tech mt-2 text-[10px] text-[#34D399]">
          Relatório salvo em: {exportedPath}
        </p>
      )}

      {showLog && recentLogs.length > 0 && (
        <div className="font-mono-tech mt-2.5 max-h-32 space-y-1.5 overflow-y-auto rounded-xl border border-[#232B3E] bg-[#090B10]/90 p-2.5 text-[10px] leading-relaxed text-[#CBD5E1]">
          {recentLogs.map((entry, idx) => (
            <div key={`${entry.timestamp}-${idx}`} className="border-b border-[#181E2E] pb-1 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`rounded px-1 py-0.5 text-[9px] font-bold ${
                    entry.level === "ERROR"
                      ? "bg-[#EF4444]/25 text-[#FCA5A5]"
                      : entry.level === "WARN"
                      ? "bg-[#F59E0B]/25 text-[#FCD34D]"
                      : "bg-[#2563EB]/25 text-[#93C5FD]"
                  }`}
                >
                  {entry.level}
                </span>
                <span className="text-[#06B6D4]">{entry.module}</span>
                <span className="text-[#64748B]">
                  {entry.timestamp.replace("T", " ").slice(0, 19)}
                </span>
              </div>
              <p className="mt-0.5 text-[#E2E8F0]">{entry.message}</p>
              {entry.details && (
                <pre className="mt-0.5 whitespace-pre-wrap break-all text-[#94A3B8]">
                  {entry.details}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
