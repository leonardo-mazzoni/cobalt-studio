import { AlertTriangle, CheckCircle2, FolderOpen, X } from "lucide-react";
import { openOutputFolder } from "../lib/tauriApi";
import { formatBytes, type BatchReport } from "../types/cobalt";

interface BatchReportBannerProps {
  report: BatchReport;
  onDismiss: () => void;
}

export function BatchReportBanner({
  report,
  onDismiss,
}: BatchReportBannerProps) {
  const diff = report.totalInputBytes - report.totalOutputBytes;
  const pct =
    report.totalInputBytes > 0
      ? Math.round((diff / report.totalInputBytes) * 100)
      : 0;
  const allOk = report.failed === 0;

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
        <div className="mt-3 space-y-1 border-t border-[#232B3E] pt-2 text-xs text-[#FCA5A5]">
          {report.items
            .filter((i) => !i.success)
            .slice(0, 4)
            .map((item) => (
              <p key={item.inputPath} className="truncate">
                • {item.inputPath}: {item.error}
              </p>
            ))}
        </div>
      )}
    </div>
  );
}
