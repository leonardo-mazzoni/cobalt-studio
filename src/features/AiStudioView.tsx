import { useCallback, useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  CheckCircle2,
  Cpu,
  Download,
  Eraser,
  FolderOpen,
  HardDrive,
  Layers,
  Loader2,
  Play,
  Save,
  Scissors,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
  ZapOff,
} from "lucide-react";
import { BatchReportBanner } from "../components/BatchReportBanner";
import { BeforeAfterSlider } from "../components/BeforeAfterSlider";
import { DropQueuePanel } from "../components/DropQueuePanel";
import { MaskPainterCanvas } from "../components/MaskPainterCanvas";
import {
  deleteAiModel,
  downloadAiModel,
  getAiStatus,
  listAiModels,
  openOutputFolder,
  pickOutputFolder,
  previewAiInpaint,
  previewAiRemoveBg,
  previewAiUpscale,
  runAiRemoveBgBatch,
  runAiUpscaleBatch,
  saveAiInpaint,
  unloadAiModel,
} from "../lib/tauriApi";
import {
  BUILTIN_PRODUCT_PRESETS,
  formatBytes,
  type AiPreviewResult,
  type AiRuntimeStatus,
  type BatchProgressEvent,
  type BatchReport,
  type ImageInfo,
  type ModelDownloadProgress,
  type ModelStatus,
} from "../types/cobalt";

interface AiStudioViewProps {
  files: ImageInfo[];
  selectedPath: string | null;
  outputDir: string;
  isLoadingFiles: boolean;
  isDragging: boolean;
  progress: BatchProgressEvent | null;
  onSetOutputDir: (dir: string) => void;
  onAddFiles: () => void;
  onSelectFile: (path: string) => void;
  onRemoveFile: (path: string) => void;
  onClearAll: () => void;
}

type AiSubTab = "remove-bg" | "inpaint" | "upscale" | "models";

export function AiStudioView({
  files,
  selectedPath,
  outputDir,
  isLoadingFiles,
  isDragging,
  progress,
  onSetOutputDir,
  onAddFiles,
  onSelectFile,
  onRemoveFile,
  onClearAll,
}: AiStudioViewProps) {
  const [subTab, setSubTab] = useState<AiSubTab>("remove-bg");
  const [models, setModels] = useState<ModelStatus[]>([]);
  const [runtime, setRuntime] = useState<AiRuntimeStatus | null>(null);
  const [downloads, setDownloads] = useState<
    Record<string, ModelDownloadProgress>
  >({});

  // Remove BG options
  const [bgModelId, setBgModelId] = useState("birefnet-lite");
  const [preferGpu, setPreferGpu] = useState(true);
  const [defringe, setDefringe] = useState(true);
  const [edgeSoftness, setEdgeSoftness] = useState(0.5);
  const [bgOutputFormat, setBgOutputFormat] = useState<"png" | "webp" | "jpg">(
    "png"
  );
  const [bgQuality, setBgQuality] = useState(92);
  const [useSolidBg, setUseSolidBg] = useState(false);
  const [solidBgHex, setSolidBgHex] = useState("#FFFFFF");
  const [chainProductPreset, setChainProductPreset] = useState(false);
  const [selectedPresetId, setSelectedPresetId] = useState(
    BUILTIN_PRODUCT_PRESETS[0].id
  );
  const [inspectBg, setInspectBg] = useState<
    "checker" | "white" | "black" | "cobalt"
  >("checker");

  // Upscale options
  const [upOutputFormat, setUpOutputFormat] = useState<"png" | "webp" | "jpg">(
    "png"
  );
  const [upQuality, setUpQuality] = useState(94);

  // Inpaint (Borracha Mágica) states
  const [brushSize, setBrushSize] = useState(36);
  const [maskBase64, setMaskBase64] = useState<string | null>(null);
  const [inpaintPreview, setInpaintPreview] = useState<AiPreviewResult | null>(
    null
  );
  const [inpaintFormat, setInpaintFormat] = useState<"png" | "webp" | "jpg">(
    "png"
  );
  const [inpaintSavedPath, setInpaintSavedPath] = useState<string | null>(null);

  // Runtime states
  const [bgPreview, setBgPreview] = useState<AiPreviewResult | null>(null);
  const [upPreview, setUpPreview] = useState<AiPreviewResult | null>(null);
  const [isInferring, setIsInferring] = useState(false);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [report, setReport] = useState<BatchReport | null>(null);

  const activeFilePath = selectedPath ?? files[0]?.path ?? null;

  const refreshModelsAndStatus = useCallback(async () => {
    try {
      const [mList, st] = await Promise.all([listAiModels(), getAiStatus()]);
      setModels(mList);
      setRuntime(st);
    } catch (err) {
      setErrorMsg(String(err));
    }
  }, []);

  useEffect(() => {
    refreshModelsAndStatus();
  }, [refreshModelsAndStatus]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen<ModelDownloadProgress>("cobalt://model-download-progress", (ev) => {
      setDownloads((prev) => ({
        ...prev,
        [ev.payload.modelId]: ev.payload,
      }));
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const bgModels = useMemo(
    () => models.filter((m) => m.category === "background_removal"),
    [models]
  );
  const currentBgModel = useMemo(
    () => models.find((m) => m.id === bgModelId),
    [models, bgModelId]
  );
  const upscaleModel = useMemo(
    () => models.find((m) => m.id === "swin2sr-x2"),
    [models]
  );
  const lamaModel = useMemo(
    () => models.find((m) => m.id === "lama-inpaint"),
    [models]
  );
  const activeFileInfo = useMemo(
    () => files.find((f) => f.path === activeFilePath) ?? null,
    [files, activeFilePath]
  );

  const handleDownloadModel = async (modelId: string) => {
    setErrorMsg(null);
    setDownloads((prev) => ({
      ...prev,
      [modelId]: {
        modelId,
        downloadedBytes: 0,
        totalBytes: 0,
        percent: 0,
        stage: "downloading",
      },
    }));
    try {
      await downloadAiModel(modelId);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
      setDownloads((prev) => {
        const next = { ...prev };
        delete next[modelId];
        return next;
      });
    }
  };

  const handleDeleteModel = async (modelId: string) => {
    setErrorMsg(null);
    try {
      await deleteAiModel(modelId);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleUnloadVram = async () => {
    try {
      await unloadAiModel();
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const buildRemoveBgOptions = () => {
    const presetObj = chainProductPreset
      ? BUILTIN_PRODUCT_PRESETS.find((p) => p.id === selectedPresetId)?.config ??
        null
      : null;

    return {
      modelId: bgModelId,
      preferGpu,
      defringe,
      edgeSoftness,
      outputFormat: bgOutputFormat,
      quality: bgQuality,
      solidBgHex: useSolidBg && !chainProductPreset ? solidBgHex : null,
      applyProductPreset: presetObj,
      overwriteExisting: false,
    };
  };

  const handleRunBgPreview = async () => {
    if (!activeFilePath) {
      setErrorMsg("Adicione uma imagem na fila para gerar o preview.");
      return;
    }
    setErrorMsg(null);
    setIsInferring(true);
    try {
      const res = await previewAiRemoveBg(
        activeFilePath,
        buildRemoveBgOptions()
      );
      setBgPreview(res);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsInferring(false);
    }
  };

  const handleRunBgBatch = async () => {
    setErrorMsg(null);
    setReport(null);
    if (files.length === 0) {
      setErrorMsg("Adicione pelo menos uma imagem na fila.");
      return;
    }
    let dir = outputDir;
    if (!dir) {
      const picked = await pickOutputFolder();
      if (!picked) return;
      dir = picked;
      onSetOutputDir(picked);
    }
    setIsBatchRunning(true);
    try {
      const res = await runAiRemoveBgBatch({
        inputPaths: files.map((f) => f.path),
        outputDir: dir,
        options: buildRemoveBgOptions(),
      });
      setReport(res);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsBatchRunning(false);
    }
  };

  const handleRunUpscalePreview = async () => {
    if (!activeFilePath) {
      setErrorMsg("Adicione uma imagem na fila para testar o Upscaler 2×.");
      return;
    }
    setErrorMsg(null);
    setIsInferring(true);
    try {
      const res = await previewAiUpscale(activeFilePath, {
        modelId: "swin2sr-x2",
        preferGpu,
        outputFormat: upOutputFormat,
        quality: upQuality,
        overwriteExisting: false,
      });
      setUpPreview(res);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsInferring(false);
    }
  };

  const handleRunUpscaleBatch = async () => {
    setErrorMsg(null);
    setReport(null);
    if (files.length === 0) {
      setErrorMsg("Adicione pelo menos uma imagem na fila.");
      return;
    }
    let dir = outputDir;
    if (!dir) {
      const picked = await pickOutputFolder();
      if (!picked) return;
      dir = picked;
      onSetOutputDir(picked);
    }
    setIsBatchRunning(true);
    try {
      const res = await runAiUpscaleBatch({
        inputPaths: files.map((f) => f.path),
        outputDir: dir,
        options: {
          modelId: "swin2sr-x2",
          preferGpu,
          outputFormat: upOutputFormat,
          quality: upQuality,
          overwriteExisting: false,
        },
      });
      setReport(res);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsBatchRunning(false);
    }
  };

  const handleRunInpaintPreview = async () => {
    if (!activeFilePath) {
      setErrorMsg("Selecione uma imagem na fila.");
      return;
    }
    if (!maskBase64) {
      setErrorMsg("Pinte com o pincel sobre o objeto/marca que deseja apagar.");
      return;
    }
    setErrorMsg(null);
    setInpaintSavedPath(null);
    setIsInferring(true);
    try {
      const res = await previewAiInpaint(activeFilePath, maskBase64, preferGpu);
      setInpaintPreview(res);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsInferring(false);
    }
  };

  const handleSaveInpaint = async () => {
    if (!activeFilePath || !maskBase64) {
      setErrorMsg("Pinte a área desejada antes de salvar.");
      return;
    }
    let dir = outputDir;
    if (!dir) {
      const picked = await pickOutputFolder();
      if (!picked) return;
      dir = picked;
      onSetOutputDir(picked);
    }
    setErrorMsg(null);
    setIsInferring(true);
    try {
      const res = await saveAiInpaint({
        path: activeFilePath,
        maskPngBase64: maskBase64,
        outputDir: dir,
        options: {
          preferGpu,
          outputFormat: inpaintFormat,
          quality: 94,
          overwriteExisting: false,
        },
      });
      if (res.outputPath) setInpaintSavedPath(res.outputPath);
      await refreshModelsAndStatus();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsInferring(false);
    }
  };

  const batchPct =
    progress && progress.total > 0
      ? Math.round((progress.completed / progress.total) * 100)
      : 0;

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden p-6">
      {/* Header + Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-[#F8FAFC]">
            Estúdio IA Local (ONNX Runtime)
          </h2>
          <p className="text-xs text-[#94A3B8]">
            Inferência 100% local na GPU via DirectML — modelos MIT/Apache 2.0
            verificados por SHA-256, zero nuvem e zero créditos.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-xl border border-[#232B3E] bg-[#111520] p-1">
            {(
              [
                ["remove-bg", "Remover Fundo", Scissors],
                ["inpaint", "Borracha Mágica", Eraser],
                ["upscale", "Upscaler 2×", Sparkles],
                ["models", "Modelos & VRAM", HardDrive],
              ] as const
            ).map(([id, label, Icon]) => {
              const active = subTab === id;
              return (
                <button
                  key={id}
                  onClick={() => setSubTab(id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                    active
                      ? "bg-[#2563EB] text-white"
                      : "text-[#94A3B8] hover:text-white"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {report && (
        <BatchReportBanner report={report} onDismiss={() => setReport(null)} />
      )}

      {errorMsg && (
        <div className="rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-2.5 text-xs text-[#FCA5A5]">
          {errorMsg}
        </div>
      )}

      {/* SUB-TAB 1: REMOVER FUNDO */}
      {subTab === "remove-bg" && (
        <div className="grid min-h-0 flex-1 grid-cols-12 gap-4">
          {/* Fila */}
          <div className="col-span-3 min-h-0">
            <DropQueuePanel
              files={files}
              selectedPath={activeFilePath}
              isLoadingFiles={isLoadingFiles}
              isDragging={isDragging}
              onAddFiles={onAddFiles}
              onSelectFile={onSelectFile}
              onRemoveFile={onRemoveFile}
              onClearAll={onClearAll}
              compact
            />
          </div>

          {/* Palco Antes/Depois */}
          <div className="col-span-5 flex min-h-0 flex-col rounded-2xl border border-[#232B3E] bg-[#111520]">
            <div className="flex items-center justify-between border-b border-[#232B3E] px-4 py-2.5">
              <span className="text-xs font-medium text-[#94A3B8]">
                Comparador Antes / Depois
              </span>
              <div className="flex items-center gap-1 rounded-lg border border-[#232B3E] bg-[#090B10] p-0.5 text-[10px]">
                {(
                  [
                    ["checker", "Xadrez"],
                    ["white", "Branco"],
                    ["black", "Preto"],
                    ["cobalt", "Azul"],
                  ] as const
                ).map(([bg, label]) => (
                  <button
                    key={bg}
                    onClick={() => setInspectBg(bg)}
                    className={`rounded-md px-2 py-1 font-medium ${
                      inspectBg === bg
                        ? "bg-[#2563EB] text-white"
                        : "text-[#94A3B8] hover:text-white"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative flex-1 p-3">
              {bgPreview ? (
                <BeforeAfterSlider
                  beforeUrl={bgPreview.beforeDataUrl}
                  afterUrl={bgPreview.afterDataUrl}
                  inspectBg={inspectBg}
                  afterLabel={
                    chainProductPreset ? "Recorte + Padronizado" : "Fundo Removido"
                  }
                />
              ) : (
                <div className="checkerboard-dark flex h-full w-full flex-col items-center justify-center rounded-xl border border-[#232B3E] p-6 text-center">
                  <Scissors className="mb-3 h-8 w-8 text-[#06B6D4]" />
                  <p className="text-sm font-medium text-[#F8FAFC]">
                    Pronto para recortar localmente
                  </p>
                  <p className="mt-1 max-w-xs text-xs text-[#94A3B8]">
                    Selecione uma foto à esquerda e clique em{" "}
                    <strong className="text-[#60A5FA]">Gerar Preview IA</strong>{" "}
                    para comparar o recorte com o slider interativo.
                  </p>
                </div>
              )}

              {isInferring && (
                <div className="absolute inset-3 flex flex-col items-center justify-center rounded-xl bg-[#090B10]/80 backdrop-blur-xs">
                  <Loader2 className="mb-2 h-7 w-7 animate-spin text-[#06B6D4]" />
                  <p className="text-xs font-medium text-white">
                    Executando rede neural localmente...
                  </p>
                  <p className="mt-1 text-[11px] text-[#94A3B8]">
                    Na 1ª execução o modelo carrega na VRAM da GPU.
                  </p>
                </div>
              )}
            </div>

            {bgPreview && (
              <div className="font-mono-tech flex items-center justify-between border-t border-[#232B3E] px-4 py-2 text-[11px] text-[#94A3B8]">
                <span className="text-[#06B6D4]">{bgPreview.providerUsed}</span>
                <span>{bgPreview.inferenceMs} ms</span>
                <span>
                  {bgPreview.outputWidth}×{bgPreview.outputHeight}
                </span>
              </div>
            )}
          </div>

          {/* Controles */}
          <div className="col-span-4 flex min-h-0 flex-col rounded-2xl border border-[#232B3E] bg-[#111520]">
            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              {/* Modelo */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#F8FAFC]">
                  Modelo de Recorte (Licença MIT)
                </label>
                <select
                  value={bgModelId}
                  onChange={(e) => setBgModelId(e.target.value)}
                  className="w-full rounded-xl border border-[#232B3E] bg-[#090B10] px-3 py-2 text-xs text-white focus:border-[#2563EB] focus:outline-none"
                >
                  {bgModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.approxMb} MB) —{" "}
                      {m.installed ? "Instalado ✓" : "Baixar"}
                    </option>
                  ))}
                </select>

                {currentBgModel && !currentBgModel.installed && (
                  <div className="mt-2 rounded-xl border border-[#2563EB]/40 bg-[#2563EB]/10 p-3">
                    <p className="text-[11px] text-[#CBD5E1]">
                      Modelo ainda não baixado ({currentBgModel.approxMb} MB •
                      SHA-256 verificado).
                    </p>
                    {downloads[currentBgModel.id] &&
                    downloads[currentBgModel.id].stage !== "done" ? (
                      <div className="mt-2 space-y-1">
                        <div className="flex justify-between text-[10px] text-[#60A5FA]">
                          <span>
                            {downloads[currentBgModel.id].stage === "verifying"
                              ? "Verificando SHA-256..."
                              : "Baixando do Hugging Face..."}
                          </span>
                          <span className="font-mono-tech">
                            {downloads[currentBgModel.id].percent}%
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-[#090B10]">
                          <div
                            className="h-full bg-[#06B6D4] transition-all"
                            style={{
                              width: `${downloads[currentBgModel.id].percent}%`,
                            }}
                          />
                        </div>
                      </div>
                    ) : (
                      <button
                        onClick={() => handleDownloadModel(currentBgModel.id)}
                        className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#3B82F6]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Baixar {currentBgModel.name}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Aceleração GPU */}
              <div className="rounded-xl border border-[#232B3E] bg-[#090B10]/70 p-3">
                <label className="flex cursor-pointer items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-[#F8FAFC]">
                    <Zap className="h-3.5 w-3.5 text-[#06B6D4]" />
                    Aceleração GPU (DirectML)
                  </span>
                  <input
                    type="checkbox"
                    checked={preferGpu}
                    onChange={(e) => setPreferGpu(e.target.checked)}
                    className="h-4 w-4 accent-[#2563EB]"
                  />
                </label>
                <p className="mt-1 text-[10px] text-[#64748B]">
                  {runtime?.directmlAvailable
                    ? "DirectML detectado no Windows (usa sua RTX 3060 via DX12)."
                    : "DirectML indisponível — rodará em CPU."}
                </p>
              </div>

              {/* Refinamento de Bordas */}
              <div className="space-y-2.5 rounded-xl border border-[#232B3E] bg-[#090B10]/70 p-3">
                <label className="flex cursor-pointer items-center justify-between text-xs">
                  <span className="text-[#F8FAFC]">
                    Defringe (remover halo de cor)
                  </span>
                  <input
                    type="checkbox"
                    checked={defringe}
                    onChange={(e) => setDefringe(e.target.checked)}
                    className="h-4 w-4 accent-[#2563EB]"
                  />
                </label>
                <div>
                  <div className="flex justify-between text-[11px] text-[#94A3B8]">
                    <span>Firmeza vs Suavidade da borda</span>
                    <span className="font-mono-tech">
                      {Math.round(edgeSoftness * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(edgeSoftness * 100)}
                    onChange={(e) =>
                      setEdgeSoftness(Number(e.target.value) / 100)
                    }
                    className="w-full"
                  />
                </div>
              </div>

              {/* Integração com Padronizador */}
              <div className="space-y-2.5 rounded-xl border border-[#2563EB]/30 bg-[#2563EB]/8 p-3">
                <label className="flex cursor-pointer items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-[#F8FAFC]">
                    <Layers className="h-3.5 w-3.5 text-[#60A5FA]" />
                    Encadear com Padronizador
                  </span>
                  <input
                    type="checkbox"
                    checked={chainProductPreset}
                    onChange={(e) => setChainProductPreset(e.target.checked)}
                    className="h-4 w-4 accent-[#2563EB]"
                  />
                </label>
                <p className="text-[10px] text-[#94A3B8]">
                  Recorta o fundo com IA e já aplica tamanho fixo, margem, fundo
                  e sombra do catálogo em 1 passo!
                </p>
                {chainProductPreset && (
                  <select
                    value={selectedPresetId}
                    onChange={(e) => setSelectedPresetId(e.target.value)}
                    className="w-full rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white"
                  >
                    {BUILTIN_PRODUCT_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.tag})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Fundo sólido simples + Formato */}
              {!chainProductPreset && (
                <div className="space-y-2.5 rounded-xl border border-[#232B3E] bg-[#090B10]/70 p-3">
                  <label className="flex cursor-pointer items-center justify-between text-xs">
                    <span className="text-[#94A3B8]">
                      Substituir fundo por cor sólida
                    </span>
                    <input
                      type="checkbox"
                      checked={useSolidBg}
                      onChange={(e) => setUseSolidBg(e.target.checked)}
                      className="h-4 w-4 accent-[#2563EB]"
                    />
                  </label>
                  {useSolidBg && (
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={solidBgHex}
                        onChange={(e) => setSolidBgHex(e.target.value)}
                        className="h-6 w-8 rounded border border-[#232B3E] bg-transparent"
                      />
                      <span className="font-mono-tech text-[11px] text-[#CBD5E1]">
                        {solidBgHex.toUpperCase()}
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div>
                      <label className="mb-1 block text-[11px] text-[#94A3B8]">
                        Formato
                      </label>
                      <select
                        value={bgOutputFormat}
                        onChange={(e) =>
                          setBgOutputFormat(
                            e.target.value as "png" | "webp" | "jpg"
                          )
                        }
                        className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#111520] px-2 py-1.5 text-xs text-white"
                      >
                        <option value="png">PNG (Alpha)</option>
                        <option value="webp">WEBP (Alpha)</option>
                        <option value="jpg">JPG</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#94A3B8]">
                        Qualidade
                      </label>
                      <input
                        type="number"
                        min={50}
                        max={100}
                        value={bgQuality}
                        onChange={(e) => setBgQuality(Number(e.target.value))}
                        className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#111520] px-2 py-1.5 text-xs text-white"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Pasta de saída */}
              <div className="flex gap-1.5">
                <input
                  type="text"
                  readOnly
                  value={outputDir}
                  placeholder="Pasta de destino para lote..."
                  className="font-mono-tech min-w-0 flex-1 rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-[11px] text-[#CBD5E1]"
                />
                <button
                  onClick={async () => {
                    const dir = await pickOutputFolder();
                    if (dir) onSetOutputDir(dir);
                  }}
                  className="rounded-lg border border-[#232B3E] bg-[#181E2E] px-2.5 py-1.5 text-[#60A5FA] hover:border-[#2563EB]"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Botões de ação */}
            <div className="space-y-2 border-t border-[#232B3E] p-3.5">
              {isBatchRunning && progress && (
                <div className="h-1.5 overflow-hidden rounded-full bg-[#181E2E]">
                  <div
                    className="h-full bg-gradient-to-r from-[#2563EB] to-[#06B6D4] transition-all"
                    style={{ width: `${batchPct}%` }}
                  />
                </div>
              )}

              <button
                onClick={handleRunBgPreview}
                disabled={
                  isInferring ||
                  isBatchRunning ||
                  !activeFilePath ||
                  !currentBgModel?.installed
                }
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#06B6D4]/50 bg-[#06B6D4]/15 px-3 py-2 text-xs font-semibold text-[#67E8F9] hover:bg-[#06B6D4]/25 disabled:opacity-40"
              >
                {isInferring ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Scissors className="h-3.5 w-3.5" />
                )}
                <span>Gerar Preview IA (foto selecionada)</span>
              </button>

              <button
                onClick={handleRunBgBatch}
                disabled={
                  isBatchRunning ||
                  isInferring ||
                  files.length === 0 ||
                  !currentBgModel?.installed
                }
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-3 py-2.5 text-xs font-semibold text-white shadow-[0_0_24px_rgba(37,99,235,0.35)] hover:bg-[#3B82F6] disabled:opacity-40"
              >
                {isBatchRunning ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Processando lote na GPU...</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>
                      Processar {files.length || ""} foto(s) com IA
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 1.5: BORRACHA MÁGICA (LAMA INPAINTING) */}
      {subTab === "inpaint" && (
        <div className="grid min-h-0 flex-1 grid-cols-12 gap-4">
          <div className="col-span-3 min-h-0">
            <DropQueuePanel
              files={files}
              selectedPath={activeFilePath}
              isLoadingFiles={isLoadingFiles}
              isDragging={isDragging}
              onAddFiles={onAddFiles}
              onSelectFile={(p) => {
                onSelectFile(p);
                setInpaintPreview(null);
              }}
              onRemoveFile={onRemoveFile}
              onClearAll={onClearAll}
              compact
            />
          </div>

          {/* Palco: Pintura de Máscara ou Comparador Antes/Depois */}
          <div className="col-span-5 flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[#232B3E] bg-[#111520]">
            {inpaintPreview ? (
              <>
                <div className="flex items-center justify-between border-b border-[#232B3E] px-4 py-2">
                  <span className="text-xs font-medium text-[#06B6D4]">
                    Resultado LaMa ({inpaintPreview.providerUsed} •{" "}
                    {inpaintPreview.inferenceMs} ms)
                  </span>
                  <button
                    onClick={() => setInpaintPreview(null)}
                    className="rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:border-[#2563EB]"
                  >
                    Voltar ao Pincel
                  </button>
                </div>
                <div className="flex-1 p-3">
                  <BeforeAfterSlider
                    beforeUrl={inpaintPreview.beforeDataUrl}
                    afterUrl={inpaintPreview.afterDataUrl}
                    inspectBg="checker"
                    afterLabel="Objeto Apagado (LaMa)"
                  />
                </div>
              </>
            ) : activeFileInfo ? (
              <MaskPainterCanvas
                imageDataUrl={activeFileInfo.thumbnailDataUrl}
                imageWidth={activeFileInfo.width}
                imageHeight={activeFileInfo.height}
                brushSize={brushSize}
                onBrushSizeChange={setBrushSize}
                onMaskChange={setMaskBase64}
              />
            ) : (
              <div className="checkerboard-dark flex h-full flex-col items-center justify-center p-6 text-center">
                <Eraser className="mb-3 h-8 w-8 text-[#06B6D4]" />
                <p className="text-sm font-medium text-white">
                  Borracha Mágica Local (LaMa ONNX)
                </p>
                <p className="mt-1 max-w-xs text-xs text-[#94A3B8]">
                  Adicione uma imagem na fila, pinte sobre fios, marcas ou
                  etiquetas e a IA reconstrói a textura mantendo 100% da
                  resolução original.
                </p>
              </div>
            )}
          </div>

          {/* Controles da Borracha */}
          <div className="col-span-4 flex min-h-0 flex-col rounded-2xl border border-[#232B3E] bg-[#111520] p-4">
            <div className="flex-1 space-y-4 overflow-y-auto">
              <div className="rounded-xl border border-[#232B3E] bg-[#090B10] p-3.5">
                <p className="text-xs font-semibold text-white">
                  LaMa Large Mask Inpainting
                </p>
                <p className="mt-1 text-[11px] text-[#94A3B8]">
                  Licença Apache 2.0 • 198 MB • Recorte inteligente ao redor da
                  área pintada + borda suavizada para preservar a nitidez
                  original.
                </p>
                {lamaModel && !lamaModel.installed && (
                  <button
                    onClick={() => handleDownloadModel("lama-inpaint")}
                    className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-medium text-white hover:bg-[#3B82F6]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>
                      {downloads["lama-inpaint"] &&
                      downloads["lama-inpaint"].stage !== "done"
                        ? `Baixando (${downloads["lama-inpaint"].percent}%)...`
                        : "Baixar LaMa (198 MB)"}
                    </span>
                  </button>
                )}
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[#94A3B8]">
                  Formato de saída
                </label>
                <select
                  value={inpaintFormat}
                  onChange={(e) =>
                    setInpaintFormat(
                      e.target.value as "png" | "webp" | "jpg"
                    )
                  }
                  className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="png">PNG</option>
                  <option value="webp">WEBP</option>
                  <option value="jpg">JPG</option>
                </select>
              </div>

              <div className="flex gap-1.5">
                <input
                  type="text"
                  readOnly
                  value={outputDir}
                  placeholder="Pasta de destino..."
                  className="font-mono-tech min-w-0 flex-1 rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-[11px] text-[#CBD5E1]"
                />
                <button
                  onClick={async () => {
                    const dir = await pickOutputFolder();
                    if (dir) onSetOutputDir(dir);
                  }}
                  className="rounded-lg border border-[#232B3E] bg-[#181E2E] px-2.5 py-1.5 text-[#60A5FA]"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </button>
              </div>

              {inpaintSavedPath && (
                <div className="rounded-xl border border-[#10B981]/40 bg-[#10B981]/10 p-3 text-xs text-[#34D399]">
                  <p className="font-medium">Imagem limpa salva com sucesso!</p>
                  <button
                    onClick={() => openOutputFolder(outputDir)}
                    className="mt-2 inline-flex items-center gap-1 rounded-lg bg-[#2563EB] px-2.5 py-1 text-[11px] text-white"
                  >
                    <FolderOpen className="h-3 w-3" />
                    <span>Abrir Pasta</span>
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-[#232B3E] pt-3">
              <button
                onClick={handleRunInpaintPreview}
                disabled={
                  isInferring ||
                  !activeFilePath ||
                  !maskBase64 ||
                  !lamaModel?.installed
                }
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#06B6D4]/50 bg-[#06B6D4]/15 px-3 py-2 text-xs font-semibold text-[#67E8F9] hover:bg-[#06B6D4]/25 disabled:opacity-40"
              >
                {isInferring ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Eraser className="h-3.5 w-3.5" />
                )}
                <span>Apagar Área Pintada (Preview)</span>
              </button>
              <button
                onClick={handleSaveInpaint}
                disabled={
                  isInferring ||
                  !activeFilePath ||
                  !maskBase64 ||
                  !lamaModel?.installed
                }
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-3 py-2.5 text-xs font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-40"
              >
                <Save className="h-3.5 w-3.5" />
                <span>Salvar Imagem Limpa</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: UPSCALER 2X */}
      {subTab === "upscale" && (
        <div className="grid min-h-0 flex-1 grid-cols-12 gap-4">
          <div className="col-span-3 min-h-0">
            <DropQueuePanel
              files={files}
              selectedPath={activeFilePath}
              isLoadingFiles={isLoadingFiles}
              isDragging={isDragging}
              onAddFiles={onAddFiles}
              onSelectFile={onSelectFile}
              onRemoveFile={onRemoveFile}
              onClearAll={onClearAll}
              compact
            />
          </div>

          <div className="col-span-5 flex min-h-0 flex-col rounded-2xl border border-[#232B3E] bg-[#111520]">
            <div className="flex items-center justify-between border-b border-[#232B3E] px-4 py-2.5">
              <span className="text-xs font-medium text-[#94A3B8]">
                Comparador Swin2SR 2×
              </span>
              {upPreview && (
                <span className="font-mono-tech text-[11px] text-[#06B6D4]">
                  {upPreview.originalWidth}×{upPreview.originalHeight} →{" "}
                  {upPreview.outputWidth}×{upPreview.outputHeight}
                </span>
              )}
            </div>
            <div className="relative flex-1 p-3">
              {upPreview ? (
                <BeforeAfterSlider
                  beforeUrl={upPreview.beforeDataUrl}
                  afterUrl={upPreview.afterDataUrl}
                  inspectBg="checker"
                  beforeLabel={`Original (${upPreview.originalWidth}×${upPreview.originalHeight})`}
                  afterLabel={`Upscale 2× (${upPreview.outputWidth}×${upPreview.outputHeight})`}
                />
              ) : (
                <div className="checkerboard-dark flex h-full w-full flex-col items-center justify-center rounded-xl border border-[#232B3E] p-6 text-center">
                  <Sparkles className="mb-3 h-8 w-8 text-[#60A5FA]" />
                  <p className="text-sm font-medium text-[#F8FAFC]">
                    Upscaler 2× com Nitidez (Swin2SR)
                  </p>
                  <p className="mt-1 max-w-xs text-xs text-[#94A3B8]">
                    Dobra a resolução de fotos pequenas de clientes processando
                    em blocos seguros de 128px para nunca estourar VRAM.
                  </p>
                </div>
              )}
              {isInferring && (
                <div className="absolute inset-3 flex flex-col items-center justify-center rounded-xl bg-[#090B10]/80 backdrop-blur-xs">
                  <Loader2 className="mb-2 h-7 w-7 animate-spin text-[#60A5FA]" />
                  <p className="text-xs font-medium text-white">
                    Aumentando resolução 2× com IA...
                  </p>
                </div>
              )}
            </div>
            {upPreview && (
              <div className="font-mono-tech flex items-center justify-between border-t border-[#232B3E] px-4 py-2 text-[11px] text-[#94A3B8]">
                <span className="text-[#06B6D4]">{upPreview.providerUsed}</span>
                <span>{upPreview.inferenceMs} ms</span>
              </div>
            )}
          </div>

          <div className="col-span-4 flex min-h-0 flex-col rounded-2xl border border-[#232B3E] bg-[#111520] p-4">
            <div className="flex-1 space-y-4">
              <div className="rounded-xl border border-[#232B3E] bg-[#090B10] p-3.5">
                <p className="text-xs font-semibold text-white">
                  Swin2SR Classical SR 2×
                </p>
                <p className="mt-1 text-[11px] text-[#94A3B8]">
                  Licença Apache 2.0 • 52 MB • Tiling 128×128 com sobreposição
                  suave (sem linhas de corte) e preservação de transparência.
                </p>
                {upscaleModel && !upscaleModel.installed && (
                  <button
                    onClick={() => handleDownloadModel("swin2sr-x2")}
                    className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#2563EB] px-3 py-2 text-xs font-medium text-white hover:bg-[#3B82F6]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>
                      {downloads["swin2sr-x2"] &&
                      downloads["swin2sr-x2"].stage !== "done"
                        ? `Baixando (${downloads["swin2sr-x2"].percent}%)...`
                        : "Baixar Swin2SR 2× (52 MB)"}
                    </span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] text-[#94A3B8]">
                    Formato
                  </label>
                  <select
                    value={upOutputFormat}
                    onChange={(e) =>
                      setUpOutputFormat(
                        e.target.value as "png" | "webp" | "jpg"
                      )
                    }
                    className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="png">PNG</option>
                    <option value="webp">WEBP</option>
                    <option value="jpg">JPG</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#94A3B8]">
                    Qualidade
                  </label>
                  <input
                    type="number"
                    min={60}
                    max={100}
                    value={upQuality}
                    onChange={(e) => setUpQuality(Number(e.target.value))}
                    className="font-mono-tech w-full rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
              </div>

              <div className="flex gap-1.5">
                <input
                  type="text"
                  readOnly
                  value={outputDir}
                  placeholder="Pasta de destino..."
                  className="font-mono-tech min-w-0 flex-1 rounded-lg border border-[#232B3E] bg-[#090B10] px-2.5 py-1.5 text-[11px] text-[#CBD5E1]"
                />
                <button
                  onClick={async () => {
                    const dir = await pickOutputFolder();
                    if (dir) onSetOutputDir(dir);
                  }}
                  className="rounded-lg border border-[#232B3E] bg-[#181E2E] px-2.5 py-1.5 text-[#60A5FA]"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="space-y-2 border-t border-[#232B3E] pt-3">
              <button
                onClick={handleRunUpscalePreview}
                disabled={
                  isInferring ||
                  isBatchRunning ||
                  !activeFilePath ||
                  !upscaleModel?.installed
                }
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#06B6D4]/50 bg-[#06B6D4]/15 px-3 py-2 text-xs font-semibold text-[#67E8F9] hover:bg-[#06B6D4]/25 disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Gerar Preview 2×</span>
              </button>
              <button
                onClick={handleRunUpscaleBatch}
                disabled={
                  isBatchRunning ||
                  isInferring ||
                  files.length === 0 ||
                  !upscaleModel?.installed
                }
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-3 py-2.5 text-xs font-semibold text-white hover:bg-[#3B82F6] disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Upscale {files.length || ""} imagem(ns) 2×</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: MODEL MANAGER & VRAM */}
      {subTab === "models" && (
        <div className="flex-1 space-y-4 overflow-y-auto">
          {/* Runtime & VRAM Status Card */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#06B6D4]/35 bg-[#111520] p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#06B6D4]/15 text-[#06B6D4]">
                <Cpu className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">
                  Runtime ONNX:{" "}
                  <span className="text-[#06B6D4]">
                    {runtime?.activeModelId
                      ? `${runtime.activeModelId} (${runtime.activeProvider})`
                      : "VRAM Livre (nenhum modelo carregado)"}
                  </span>
                </p>
                <p className="font-mono-tech text-[11px] text-[#94A3B8]">
                  Pasta segura (preservada em updates):{" "}
                  {runtime?.modelsDirectory ?? "—"}
                </p>
              </div>
            </div>

            <button
              onClick={handleUnloadVram}
              disabled={!runtime?.activeModelId}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#232B3E] bg-[#181E2E] px-3.5 py-2 text-xs font-medium text-[#F8FAFC] hover:border-[#EF4444]/50 hover:text-[#FCA5A5] disabled:opacity-40"
            >
              <ZapOff className="h-3.5 w-3.5" />
              <span>Liberar VRAM</span>
            </button>
          </div>

          {/* Model Catalog Grid */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {models.map((model) => {
              const dl = downloads[model.id];
              const isDownloading =
                dl && (dl.stage === "downloading" || dl.stage === "verifying");

              return (
                <div
                  key={model.id}
                  className="flex flex-col justify-between rounded-2xl border border-[#232B3E] bg-[#111520] p-5"
                >
                  <div>
                    <div className="mb-2 flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-semibold text-white">
                            {model.name}
                          </h3>
                          {model.recommended && (
                            <span className="rounded-full bg-[#2563EB]/20 px-2 py-0.5 text-[10px] font-medium text-[#60A5FA]">
                              Recomendado
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
                          {model.description}
                        </p>
                      </div>
                      {model.installed && (
                        <CheckCircle2 className="h-5 w-5 shrink-0 text-[#10B981]" />
                      )}
                    </div>

                    <div className="font-mono-tech mt-3 flex flex-wrap gap-1.5 text-[10px]">
                      <span className="rounded-md bg-[#10B981]/12 px-2 py-0.5 text-[#34D399]">
                        {model.license}
                      </span>
                      <span className="rounded-md bg-[#06B6D4]/12 px-2 py-0.5 text-[#06B6D4]">
                        {model.vramEstimate}
                      </span>
                      <span className="rounded-md bg-[#181E2E] px-2 py-0.5 text-[#94A3B8]">
                        {model.installed
                          ? formatBytes(model.installedBytes)
                          : `~${model.approxMb} MB`}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#181E2E] px-2 py-0.5 text-[#64748B]">
                        <ShieldCheck className="h-3 w-3 text-[#10B981]" />
                        SHA256:{model.sha256Short}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 border-t border-[#232B3E] pt-3">
                    {isDownloading ? (
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[11px] text-[#60A5FA]">
                          <span>
                            {dl.stage === "verifying"
                              ? "Validando hash criptográfico SHA-256..."
                              : `Baixando (${formatBytes(dl.downloadedBytes)} / ${formatBytes(dl.totalBytes)})`}
                          </span>
                          <span className="font-mono-tech">{dl.percent}%</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-[#090B10]">
                          <div
                            className="h-full bg-gradient-to-r from-[#2563EB] to-[#06B6D4] transition-all"
                            style={{ width: `${dl.percent}%` }}
                          />
                        </div>
                      </div>
                    ) : model.installed ? (
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-[#34D399]">
                          Pronto para uso 100% offline
                        </span>
                        <button
                          onClick={() => handleDeleteModel(model.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#232B3E] bg-[#181E2E] px-2.5 py-1.5 text-xs text-[#94A3B8] hover:border-[#EF4444]/40 hover:text-[#FCA5A5]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Remover</span>
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => handleDownloadModel(model.id)}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B82F6]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Baixar Modelo ({model.approxMb} MB)</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
