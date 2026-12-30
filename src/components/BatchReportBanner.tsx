import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FolderOpen,
  Terminal,
  X,
} from "lucide-react";
import {
  exportDiagnosticLogs,
  getAppLogs,
  openOutputFolder,
} from "../lib/tauriApi";
import { formatBytes, type BatchReport, type LogEntry } from "../types/cobalt";

interface BatchReportBannerProps {
  report: BatchReport;
  onDismiss: () => void;
  onOpenLogs?: () => void;
}

export function BatchReportBanner({
  report,
  onDismiss,
  onOpenLogs,
}: BatchReportBannerProps) {
  const [errorLogs, setErrorLogs] = useState<LogEntry[]>([]);
  const [copied, setCopied] = useState(false);
  const [exportedPath, setExportedPath] = useState<string | null>(null);

  const diff = report.totalInputBytes - report.totalOutputBytes;
  const pct =
    report.totalInputBytes > 0
      ? Math.round((diff / report.totalInputBytes) * 100)
      : 0;
  const allOk = report.failed === 0;

  useEffect(() => {
    if (report.failed <= 0) {
      setErrorLogs([]);
      return;
    }
    let active = true;
    getAppLogs(8)
      .then((entries) => {
        if (!active) return;
        const relevant = entries.filter(
          (e) => e.level === "ERROR" || e.level === "WARN"
        );
        setErrorLogs(
          relevant.length > 0 ? relevant.slice(0, 3) : entries.slice(0, 2)
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [report]);

  const handleCopyErrors = async () => {
    const failedLines = report.items
      .filter((i) => !i.success)
      .map((i) => `• ${i.inputPath}: ${i.error}`);
    const logLines = errorLogs.map(
      (l) =>
        `[${l.timestamp}] [${l.level}] [${l.module}] ${l.message}${
          l.details ? `\n  ${l.details}` : ""
        }`
    );
    try {
      await navigator.clipboard.writeText(
        [...failedLines, "--- LOG TÉCNICO ---", ...logLines].join("\n")
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div
      className={`rounded-2xl border p-4 ${
        allOk
          ? "border-[#10B981]/40 bg-[#10B981]/10"
          : "border-[#F59E0B]/40 bg-[#F59E0B]/10"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {allOk ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-[#10B981]" />
          ) : (
            <AlertTriangle className="h-5 w-5 shrink-0 text-[#F59E0B]" />
          )}
          <div>
            <p className="text-sm font-semibold text-[#F8FAFC]">
              {report.succeeded} de {report.total} arquivo(s) processado(s) com
              segurança
            </p>
            <p className="font-mono-tech text-xs text-[#94A3B8]">
              {formatBytes(report.totalInputBytes)} →{" "}
              {formatBytes(report.totalOutputBytes)}{" "}
              {pct > 0 ? (
                <span className="text-[#34D399]">(-{pct}% menor)</span>
              ) : pct < 0 ? (
                <span className="text-[#60A5FA]">(+{Math.abs(pct)}%)</span>
              ) : null}{" "}
              • EXIF removido • Escrita atômica OK
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => openOutputFolder(report.outputDir)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563EB] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#3B82F6]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>Abrir Pasta</span>
          </button>
          <button
            onClick={onDismiss}
            className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-[#181E2E] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {report.failed > 0 && (
        <div className="mt-3 space-y-2 border-t border-[#232B3E] pt-2.5 text-xs">
          <div className="space-y-1 text-[#FCA5A5]">
            {report.items
              .filter((i) => !i.success)
              .slice(0, 4)
              .map((item) => (
                <p key={item.inputPath} className="break-words">
                  • {item.inputPath}: {item.error}
                </p>
              ))}
          </div>

          {/* Log técnico imediatamente abaixo do erro */}
          {errorLogs.length > 0 && (
            <div className="font-mono-tech max-h-28 space-y-1 overflow-y-auto rounded-xl border border-[#232B3E] bg-[#090B10]/90 p-2.5 text-[10px] text-[#CBD5E1]">
              {errorLogs.map((l, idx) => (
                <div key={`${l.timestamp}-${idx}`}>
                  <span className="text-[#F87171]">[{l.level}]</span>{" "}
                  <span className="text-[#06B6D4]">[{l.module}]</span>{" "}
                  <span>{l.message}</span>
                  {l.details && (
                    <pre className="mt-0.5 whitespace-pre-wrap break-all text-[#94A3B8]">
                      {l.details}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              onClick={handleCopyErrors}
              className="inline-flex items-center gap-1 rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#2563EB]"
            >
              {copied ? (
                <Check className="h-3 w-3 text-[#34D399]" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              <span>{copied ? "Log Copiado" : "Copiar Log"}</span>
            </button>
            <button
              onClick={async () => {
                const p = await exportDiagnosticLogs();
                if (p) setExportedPath(p);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#2563EB]"
            >
              <Download className="h-3 w-3" />
              <span>Exportar Diagnóstico (.txt)</span>
            </button>
            {onOpenLogs && (
              <button
                onClick={onOpenLogs}
                className="inline-flex items-center gap-1 rounded-lg border border-[#2563EB]/40 bg-[#2563EB]/15 px-2.5 py-1 text-[11px] text-[#93C5FD] hover:bg-[#2563EB]/25"
              >
                <Terminal className="h-3 w-3" />
                <span>Abrir Histórico de Logs</span>
              </button>
            )}
            {exportedPath && (
              <span className="font-mono-tech text-[10px] text-[#34D399]">
                Salvo: {exportedPath}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
