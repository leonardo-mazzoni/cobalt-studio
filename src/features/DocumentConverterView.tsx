import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Combine,
  Download,
  FileImage,
  FilePlus2,
  FileText,
  FolderOpen,
  Loader2,
  Play,
  RefreshCw,
  Scissors,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { BatchReportBanner } from "../components/BatchReportBanner";
import {
  convertDocumentsBatch,
  getDocumentEngines,
  imagesToPdf,
  inspectDocuments,
  installLibreOfficeEngine,
  mergePdfs,
  openOutputFolder,
  pickDocumentFiles,
  pickOutputFolder,
  splitPdf,
} from "../lib/tauriApi";
import {
  formatBytes,
  type BatchProgressEvent,
  type BatchReport,
  type DocEnginesStatus,
  type DocInfo,
  type FileProcessResult,
  type ImageInfo,
} from "../types/cobalt";

interface DocumentConverterViewProps {
  docs: DocInfo[];
  imagesQueue: ImageInfo[];
  outputDir: string;
  isLoadingDocs: boolean;
  progress: BatchProgressEvent | null;
  onSetOutputDir: (dir: string) => void;
  onAddDocs: (paths: string[]) => void;
  onRemoveDoc: (path: string) => void;
  onClearDocs: () => void;
  onAddImages: () => void;
  onOpenLogs: () => void;
}

type DocSubTab = "convert" | "pdf-tools";

const TARGET_DOC_FORMATS = [
  { id: "pdf", label: "PDF", desc: "Universal pronto para envio" },
  { id: "docx", label: "DOCX", desc: "Word editável" },
  { id: "html", label: "HTML", desc: "Página web limpa" },
  { id: "md", label: "MD", desc: "Markdown estruturado" },
  { id: "txt", label: "TXT", desc: "Texto puro sem formatação" },
] as const;

export function DocumentConverterView({
  docs,
  imagesQueue,
  outputDir,
  isLoadingDocs,
  progress,
  onSetOutputDir,
  onAddDocs,
  onRemoveDoc,
  onClearDocs,
  onAddImages,
  onOpenLogs,
}: DocumentConverterViewProps) {
  const [subTab, setSubTab] = useState<DocSubTab>("convert");
  const [engines, setEngines] = useState<DocEnginesStatus | null>(null);
  const [installHint, setInstallHint] = useState<string | null>(null);
  const [targetFormat, setTargetFormat] = useState<
    "pdf" | "docx" | "html" | "txt" | "md"
  >("pdf");
  const [overwriteExisting, setOverwriteExisting] = useState(false);

  // PDF Tools states
  const [mergeName, setMergeName] = useState("documentos_unidos");
  const [imgPdfName, setImgPdfName] = useState("catalogo_imagens");
  const [imgPageMode, setImgPageMode] = useState<"a4" | "fit">("a4");
  const [splitTargetPath, setSplitTargetPath] = useState<string>("");
  const [splitRange, setSplitRange] = useState("all");

  const [isRunning, setIsRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<BatchReport | null>(null);
  const [singleResult, setSingleResult] = useState<FileProcessResult | null>(
    null
  );

  const refreshEngines = useCallback(() => {
    getDocumentEngines()
      .then(setEngines)
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshEngines();
  }, [refreshEngines]);

  const pdfDocs = docs.filter((d) => d.format === "PDF");

  useEffect(() => {
    if (!splitTargetPath && pdfDocs.length > 0) {
      setSplitTargetPath(pdfDocs[0].path);
    }
  }, [pdfDocs, splitTargetPath]);

  const handlePickDocs = async () => {
    const picked = await pickDocumentFiles();
    if (picked.length > 0) onAddDocs(picked);
  };

  const ensureOutputDir = async (): Promise<string | null> => {
    if (outputDir) return outputDir;
    const picked = await pickOutputFolder();
    if (picked) onSetOutputDir(picked);
    return picked;
  };

  const handleConvertDocs = async () => {
    setErrorMsg(null);
    setReport(null);
    setSingleResult(null);
    if (docs.length === 0) {
      setErrorMsg("Adicione pelo menos um documento à fila.");
      return;
    }
    const dir = await ensureOutputDir();
    if (!dir) return;

    setIsRunning(true);
    try {
      const res = await convertDocumentsBatch({
        inputPaths: docs.map((d) => d.path),
        outputDir: dir,
        targetFormat,
        overwriteExisting,
      });
      setReport(res);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsRunning(false);
    }
  };

  const handleMergePdfs = async () => {
    setErrorMsg(null);
    setReport(null);
    setSingleResult(null);
    if (pdfDocs.length < 2) {
      setErrorMsg("Adicione pelo menos 2 arquivos PDF na fila de documentos.");
      return;
    }
    const dir = await ensureOutputDir();
    if (!dir) return;

    setIsRunning(true);
    try {
      const res = await mergePdfs({
        inputPaths: pdfDocs.map((d) => d.path),
        outputDir: dir,
        outputName: mergeName,
        overwriteExisting,
      });
      setSingleResult(res);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsRunning(false);
    }
  };

  const handleSplitPdf = async () => {
    setErrorMsg(null);
    setReport(null);
    setSingleResult(null);
    const chosen = splitTargetPath || pdfDocs[0]?.path;
    if (!chosen) {
      setErrorMsg("Adicione um arquivo PDF na fila para dividir.");
      return;
    }
    const dir = await ensureOutputDir();
    if (!dir) return;

    setIsRunning(true);
    try {
      const res = await splitPdf({
        inputPath: chosen,
        outputDir: dir,
        pageRanges: splitRange,
        overwriteExisting,
      });
      setReport(res);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsRunning(false);
    }
  };

  const handleImagesToPdf = async () => {
    setErrorMsg(null);
    setReport(null);
    setSingleResult(null);
    if (imagesQueue.length === 0) {
      setErrorMsg(
        "Adicione imagens na fila (clique em Adicionar Imagens ou arraste fotos para a janela)."
      );
      return;
    }
    const dir = await ensureOutputDir();
    if (!dir) return;

    setIsRunning(true);
    try {
      const res = await imagesToPdf({
        inputPaths: imagesQueue.map((i) => i.path),
        outputDir: dir,
        outputName: imgPdfName,
        pageMode: imgPageMode,
        overwriteExisting,
      });
      setSingleResult(res);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsRunning(false);
    }
  };

  const pct =
    progress && progress.total > 0
      ? Math.round((progress.completed / progress.total) * 100)
      : 0;

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight text-[#F8FAFC]">
              Documentos & PDF
            </h2>
            <span className="font-mono-tech rounded-full border border-[#06B6D4]/40 bg-[#06B6D4]/15 px-2 py-0.5 text-[10px] font-semibold text-[#06B6D4]">
              v0.2.5-beta
            </span>
          </div>
          <p className="text-xs text-[#94A3B8]">
            Converta PDF, DOCX, PPTX, Markdown, HTML e TXT localmente + junte,
            divida e gere PDFs 100% offline em Rust.
          </p>
        </div>

        <div className="flex rounded-xl border border-[#232B3E] bg-[#111520] p-1">
          {(
            [
              ["convert", "Converter Documentos", FileText],
              ["pdf-tools", "Ferramentas PDF", Combine],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setSubTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                subTab === id
                  ? "bg-[#2563EB] text-white"
                  : "text-[#94A3B8] hover:text-white"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Motores Locais Status Bar */}
      <div className="space-y-2 rounded-xl border border-[#232B3E] bg-[#111520] px-4 py-3 text-[11px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-[#34D399]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Rust PDF / OOXML (Imagens+Tabelas)
            </span>
            <span
              className={`inline-flex items-center gap-1.5 ${
                engines?.edgeHeadlessAvailable
                  ? "text-[#34D399]"
                  : "text-[#94A3B8]"
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Edge Headless PDF{" "}
              {engines?.edgeHeadlessAvailable ? "(Ativo)" : "(Indisponível)"}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 ${
                engines?.highFidelityPdfToDocx
                  ? "text-[#34D399]"
                  : "text-[#F59E0B]"
              }`}
            >
              {engines?.highFidelityPdfToDocx ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5" />
              )}
              {engines?.libreofficeAvailable
                ? "LibreOffice (Alta Fidelidade PDF ↔ DOCX)"
                : engines?.msWordAvailable
                ? "Microsoft Word (Alta Fidelidade PDF ↔ DOCX)"
                : "LibreOffice não instalado (necessário p/ PDF → DOCX com imagens)"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {!engines?.libreofficeAvailable && (
              <button
                onClick={async () => {
                  try {
                    const msg = await installLibreOfficeEngine();
                    setInstallHint(msg);
                  } catch (e) {
                    setErrorMsg(String(e));
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#3B82F6]"
              >
                <Download className="h-3 w-3" />
                <span>Instalar LibreOffice (Gratuito)</span>
              </button>
            )}
            <button
              onClick={refreshEngines}
              title="Reverificar motores instalados"
              className="inline-flex items-center gap-1 rounded-lg border border-[#232B3E] bg-[#090B10] px-2 py-1 text-[11px] text-[#94A3B8] hover:border-[#2563EB] hover:text-white"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Reverificar</span>
            </button>
            <button
              onClick={onOpenLogs}
              className="inline-flex items-center gap-1 rounded-lg border border-[#232B3E] bg-[#090B10] px-2 py-1 text-[11px] text-[#60A5FA] hover:border-[#2563EB]"
            >
              <Terminal className="h-3 w-3" />
              <span>Ver Logs</span>
            </button>
          </div>
        </div>
        {installHint && (
          <p className="text-[11px] text-[#60A5FA]">{installHint}</p>
        )}
      </div>

      {report && (
        <div className="space-y-2">
          <BatchReportBanner report={report} onDismiss={() => setReport(null)} />
          {report.failed > 0 && (
            <button
              onClick={onOpenLogs}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-1.5 text-xs font-medium text-[#FCA5A5] hover:bg-[#EF4444]/20"
            >
              <Terminal className="h-3.5 w-3.5" />
              <span>Abrir Logs Detalhados e Exportar Diagnóstico</span>
            </button>
          )}
        </div>
      )}

      {singleResult && singleResult.success && singleResult.outputPath && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#10B981]/40 bg-[#10B981]/10 p-4">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-5 w-5 text-[#10B981]" />
            <div>
              <p className="text-sm font-semibold text-white">
                PDF gerado com sucesso ({singleResult.width} página(s) •{" "}
                {formatBytes(singleResult.outputBytes)})
              </p>
              <p className="font-mono-tech text-[11px] text-[#94A3B8]">
                {singleResult.outputPath}
              </p>
            </div>
          </div>
          <button
            onClick={() => openOutputFolder(outputDir)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563EB] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#3B82F6]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>Abrir Pasta</span>
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-2.5 text-xs text-[#FCA5A5]">
          {errorMsg}
        </div>
      )}

      {/* SUB-TAB 1: CONVERTER DOCUMENTOS */}
      {subTab === "convert" && (
        <div className="grid min-h-0 flex-1 grid-cols-12 gap-5">
          {/* Fila de documentos */}
          <div className="col-span-7 flex min-h-0 flex-col rounded-2xl border border-[#232B3E] bg-[#111520]">
            <div className="flex items-center justify-between border-b border-[#232B3E] px-4 py-3">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
                  Fila de Documentos ({docs.length})
                </h3>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={handlePickDocs}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#3B82F6]"
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                  <span>Adicionar Docs</span>
                </button>
                {docs.length > 0 && (
                  <button
                    onClick={onClearDocs}
                    className="rounded-lg border border-[#232B3E] bg-[#181E2E] p-1.5 text-[#94A3B8] hover:text-[#EF4444]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {isLoadingDocs && (
                <div className="mb-3 flex items-center gap-2 rounded-xl border border-[#2563EB]/40 bg-[#2563EB]/10 px-3 py-2 text-xs text-[#60A5FA]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Analisando documentos e calculando SHA-256...</span>
                </div>
              )}

              {docs.length === 0 ? (
                <button
                  onClick={handlePickDocs}
                  className="flex h-full min-h-[240px] w-full flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#232B3E] bg-[#090B10]/60 px-6 text-center hover:border-[#2563EB]/60"
                >
                  <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#2563EB]/15 text-[#60A5FA]">
                    <FileText className="h-6 w-6" />
                  </div>
                  <p className="text-sm font-medium text-[#F8FAFC]">
                    Arraste documentos ou clique para selecionar
                  </p>
                  <p className="mt-1 text-xs text-[#94A3B8]">
                    PDF, DOCX, PPTX, XLSX, Markdown, HTML, TXT, ODT, RTF
                  </p>
                </button>
              ) : (
                <div className="space-y-2">
                  {docs.map((doc) => (
                    <div
                      key={doc.path}
                      className="group flex items-center gap-3 rounded-xl border border-[#232B3E] bg-[#090B10]/70 p-3"
                    >
                      <div className="font-mono-tech flex h-10 w-12 shrink-0 items-center justify-center rounded-lg bg-[#2563EB]/15 text-[11px] font-bold text-[#60A5FA]">
                        {doc.format}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-[#F8FAFC]">
                          {doc.fileName}
                        </p>
                        <div className="font-mono-tech mt-0.5 flex items-center gap-2 text-[10px] text-[#94A3B8]">
                          <span>{formatBytes(doc.sizeBytes)}</span>
                          {doc.pageCount !== null && (
                            <span className="text-[#06B6D4]">
                              {doc.pageCount} pág.
                            </span>
                          )}
                          <span className="text-[#64748B]">
                            SHA:{doc.sha256Short}
                          </span>
                        </div>
                      </div>
                      <button
                        onClick={() => onRemoveDoc(doc.path)}
                        className="rounded-lg p-1 text-[#64748B] opacity-0 hover:text-[#EF4444] group-hover:opacity-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Configurações de conversão */}
          <div className="col-span-5 flex min-h-0 flex-col rounded-2xl border border-[#232B3E] bg-[#111520] p-5">
            <div className="flex-1 space-y-5 overflow-y-auto">
              <div>
                <label className="mb-2 block text-xs font-medium text-[#F8FAFC]">
                  Converter para
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {TARGET_DOC_FORMATS.map((fmt) => (
                    <button
                      key={fmt.id}
                      onClick={() => setTargetFormat(fmt.id)}
                      className={`rounded-xl border p-3 text-left transition-all ${
                        targetFormat === fmt.id
                          ? "border-[#2563EB] bg-[#2563EB]/20 text-white"
                          : "border-[#232B3E] bg-[#090B10] text-[#94A3B8] hover:border-[#3B82F6]/40"
                      }`}
                    >
                      <div className="font-mono-tech text-xs font-semibold">
                        .{fmt.label}
                      </div>
                      <div className="text-[10px] text-[#64748B]">
                        {fmt.desc}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#F8FAFC]">
                  Pasta de Saída
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    readOnly
                    value={outputDir}
                    placeholder="Escolha onde salvar..."
                    className="font-mono-tech min-w-0 flex-1 rounded-xl border border-[#232B3E] bg-[#090B10] px-3 py-2 text-[11px] text-[#CBD5E1]"
                  />
                  <button
                    onClick={async () => {
                      const d = await pickOutputFolder();
                      if (d) onSetOutputDir(d);
                    }}
                    className="rounded-xl border border-[#232B3E] bg-[#181E2E] px-3 py-2 text-xs text-[#60A5FA] hover:border-[#2563EB]"
                  >
                    <FolderOpen className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#94A3B8]">
                <input
                  type="checkbox"
                  checked={overwriteExisting}
                  onChange={(e) => setOverwriteExisting(e.target.checked)}
                  className="h-4 w-4 accent-[#2563EB]"
                />
                <span>Sobrescrever se já existir na saída</span>
              </label>
            </div>

            <div className="border-t border-[#232B3E] pt-4">
              {isRunning && progress && (
                <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-[#181E2E]">
                  <div
                    className="h-full bg-gradient-to-r from-[#2563EB] to-[#06B6D4] transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              )}
              <button
                onClick={handleConvertDocs}
                disabled={isRunning || docs.length === 0}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-4 py-3 text-sm font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-45"
              >
                {isRunning ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4 fill-current" />
                )}
                <span>Converter {docs.length || ""} documento(s)</span>
                <ArrowRight className="h-4 w-4" />
                <span className="font-mono-tech uppercase">.{targetFormat}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: FERRAMENTAS PDF NATIVAS EM RUST */}
      {subTab === "pdf-tools" && (
        <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto md:grid-cols-3">
          {/* Card 1: Juntar PDFs */}
          <div className="flex flex-col justify-between rounded-2xl border border-[#232B3E] bg-[#111520] p-5">
            <div className="space-y-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#2563EB]/20 text-[#60A5FA]">
                <Combine className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-semibold text-white">
                Juntar PDFs (Merge)
              </h3>
              <p className="text-xs text-[#94A3B8]">
                Une todos os PDFs da fila ({pdfDocs.length} PDF(s) carregado(s))
                em um único documento preservando qualidade original.
              </p>
              <div>
                <label className="mb-1 block text-[11px] text-[#94A3B8]">
                  Nome do arquivo final
                </label>
                <input
                  type="text"
                  value={mergeName}
                  onChange={(e) => setMergeName(e.target.value)}
                  className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <button
                onClick={handlePickDocs}
                className="w-full rounded-lg border border-[#232B3E] bg-[#181E2E] py-1.5 text-xs text-[#CBD5E1] hover:border-[#2563EB]"
              >
                + Adicionar PDFs ({pdfDocs.length})
              </button>
            </div>

            <button
              onClick={handleMergePdfs}
              disabled={isRunning || pdfDocs.length < 2}
              className="mt-4 w-full rounded-xl bg-[#2563EB] py-2.5 text-xs font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-40"
            >
              Juntar {pdfDocs.length} PDFs
            </button>
          </div>

          {/* Card 2: Dividir PDF */}
          <div className="flex flex-col justify-between rounded-2xl border border-[#232B3E] bg-[#111520] p-5">
            <div className="space-y-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#06B6D4]/20 text-[#06B6D4]">
                <Scissors className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-semibold text-white">
                Dividir / Extrair Páginas
              </h3>
              <p className="text-xs text-[#94A3B8]">
                Separe todas as páginas individualmente (<code>all</code>) ou
                extraia um intervalo (ex.: <code>1-3, 5</code>).
              </p>

              <div>
                <label className="mb-1 block text-[11px] text-[#94A3B8]">
                  PDF selecionado
                </label>
                <select
                  value={splitTargetPath}
                  onChange={(e) => setSplitTargetPath(e.target.value)}
                  className="w-full rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white"
                >
                  {pdfDocs.length === 0 && (
                    <option value="">Nenhum PDF na fila</option>
                  )}
                  {pdfDocs.map((d) => (
                    <option key={d.path} value={d.path}>
                      {d.fileName} ({d.pageCount ?? "?"} pág.)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[#94A3B8]">
                  Páginas (all ou 1-3, 5)
                </label>
                <input
                  type="text"
                  value={splitRange}
                  onChange={(e) => setSplitRange(e.target.value)}
                  placeholder="all"
                  className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white"
                />
              </div>
            </div>

            <button
              onClick={handleSplitPdf}
              disabled={isRunning || pdfDocs.length === 0}
              className="mt-4 w-full rounded-xl bg-[#2563EB] py-2.5 text-xs font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-40"
            >
              Dividir PDF
            </button>
          </div>

          {/* Card 3: Imagens -> PDF */}
          <div className="flex flex-col justify-between rounded-2xl border border-[#232B3E] bg-[#111520] p-5">
            <div className="space-y-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#2563EB]/20 text-[#60A5FA]">
                <FileImage className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-semibold text-white">
                Imagens → PDF
              </h3>
              <p className="text-xs text-[#94A3B8]">
                Transforma as {imagesQueue.length} imagem(ns) da sua fila em um
                catálogo PDF pronto para enviar ao cliente.
              </p>

              <div>
                <label className="mb-1 block text-[11px] text-[#94A3B8]">
                  Nome do PDF
                </label>
                <input
                  type="text"
                  value={imgPdfName}
                  onChange={(e) => setImgPdfName(e.target.value)}
                  className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    ["a4", "Folha A4"],
                    ["fit", "Tamanho real"],
                  ] as const
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    onClick={() => setImgPageMode(m)}
                    className={`rounded-lg border py-1.5 text-[11px] font-medium ${
                      imgPageMode === m
                        ? "border-[#2563EB] bg-[#2563EB]/20 text-white"
                        : "border-[#232B3E] bg-[#090B10] text-[#94A3B8]"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <button
                onClick={onAddImages}
                className="w-full rounded-lg border border-[#232B3E] bg-[#181E2E] py-1.5 text-xs text-[#CBD5E1] hover:border-[#2563EB]"
              >
                + Adicionar Imagens ({imagesQueue.length})
              </button>
            </div>

            <button
              onClick={handleImagesToPdf}
              disabled={isRunning || imagesQueue.length === 0}
              className="mt-4 w-full rounded-xl bg-[#2563EB] py-2.5 text-xs font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-40"
            >
              Gerar PDF ({imagesQueue.length} img)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// Re-export helper para uso no App.tsx se necessário
export { inspectDocuments };
