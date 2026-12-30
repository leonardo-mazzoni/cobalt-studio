import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import type {
  AiPreviewResult,
  AiRuntimeStatus,
  BatchReport,
  ChannelUpdateInfo,
  ConvertBatchRequest,
  DocConvertBatchRequest,
  DocEnginesStatus,
  DocInfo,
  EditorImagePreview,
  ExportRefinedCutoutRequest,
  FileProcessResult,
  ImageInfo,
  ImagesToPdfRequest,
  LogEntry,
  MergePdfsRequest,
  ModelStatus,
  ProductPresetConfig,
  ProductPreviewResult,
  RemoveBgBatchRequest,
  RemoveBgOptions,
  SaveInpaintRequest,
  SplitPdfRequest,
  StandardizeBatchRequest,
  SystemSecurityInfo,
  UpdateChannel,
  UpscaleBatchRequest,
  UpscaleOptions,
} from "../types/cobalt";

export async function pickImageFiles(): Promise<string[]> {
  const selected = await open({
    multiple: true,
    title: "Selecionar imagens",
    filters: [
      {
        name: "Imagens suportadas",
        extensions: [
          "png",
          "jpg",
          "jpeg",
          "webp",
          "bmp",
          "tif",
          "tiff",
          "gif",
          "ico",
          "qoi",
          "svg",
        ],
      },
    ],
  });

  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function pickOutputFolder(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: "Escolher pasta de saída",
  });
  return typeof selected === "string" ? selected : null;
}

export async function inspectImages(paths: string[]): Promise<ImageInfo[]> {
  return invoke<ImageInfo[]>("inspect_images", { paths });
}

export async function convertImagesBatch(
  request: ConvertBatchRequest
): Promise<BatchReport> {
  return invoke<BatchReport>("convert_images_batch", { request });
}

export async function previewProductStandard(
  path: string,
  config: ProductPresetConfig
): Promise<ProductPreviewResult> {
  return invoke<ProductPreviewResult>("preview_product_standard", {
    path,
    config,
  });
}

export async function standardizeProductsBatch(
  request: StandardizeBatchRequest
): Promise<BatchReport> {
  return invoke<BatchReport>("standardize_products_batch", { request });
}

export async function getSystemSecurityInfo(): Promise<SystemSecurityInfo> {
  return invoke<SystemSecurityInfo>("get_system_security_info");
}

export async function openOutputFolder(dirPath: string): Promise<void> {
  await openPath(dirPath);
}

export async function openExternalUrl(url: string): Promise<void> {
  await openUrl(url);
}

export async function checkChannelUpdate(
  channel: UpdateChannel,
  allowChannelSwitch = false
): Promise<ChannelUpdateInfo> {
  return invoke<ChannelUpdateInfo>("check_channel_update", {
    channel,
    allowChannelSwitch,
  });
}

export async function installPendingUpdate(): Promise<void> {
  return invoke<void>("install_pending_update");
}

export async function relaunchApp(): Promise<void> {
  await relaunch();
}

// === FASE 2: IA LOCAL ===

export async function listAiModels(): Promise<ModelStatus[]> {
  return invoke<ModelStatus[]>("list_ai_models");
}

export async function downloadAiModel(modelId: string): Promise<ModelStatus> {
  return invoke<ModelStatus>("download_ai_model", { modelId });
}

export async function deleteAiModel(modelId: string): Promise<void> {
  return invoke<void>("delete_ai_model", { modelId });
}

export async function getAiStatus(): Promise<AiRuntimeStatus> {
  return invoke<AiRuntimeStatus>("get_ai_status");
}

export async function unloadAiModel(): Promise<void> {
  return invoke<void>("unload_ai_model");
}

export async function getEditorPreview(
  path: string
): Promise<EditorImagePreview> {
  return invoke<EditorImagePreview>("get_editor_preview", { path });
}

export async function previewAiRemoveBg(
  path: string,
  options: RemoveBgOptions
): Promise<AiPreviewResult> {
  return invoke<AiPreviewResult>("preview_ai_remove_bg", { path, options });
}

export async function exportAiRefinedCutout(
  request: ExportRefinedCutoutRequest
): Promise<FileProcessResult> {
  return invoke<FileProcessResult>("export_ai_refined_cutout", { request });
}

export async function runAiRemoveBgBatch(
  request: RemoveBgBatchRequest
): Promise<BatchReport> {
  return invoke<BatchReport>("run_ai_remove_bg_batch", { request });
}

export async function previewAiUpscale(
  path: string,
  options: UpscaleOptions
): Promise<AiPreviewResult> {
  return invoke<AiPreviewResult>("preview_ai_upscale", { path, options });
}

export async function runAiUpscaleBatch(
  request: UpscaleBatchRequest
): Promise<BatchReport> {
  return invoke<BatchReport>("run_ai_upscale_batch", { request });
}

// === FASE 3 (BETA): BORRACHA MÁGICA (LAMA) + DOCUMENTOS & PDF ===

export async function previewAiInpaint(
  path: string,
  maskPngBase64: string,
  preferGpu: boolean
): Promise<AiPreviewResult> {
  return invoke<AiPreviewResult>("preview_ai_inpaint", {
    path,
    maskPngBase64,
    preferGpu,
  });
}

export async function saveAiInpaint(
  request: SaveInpaintRequest
): Promise<FileProcessResult> {
  return invoke<FileProcessResult>("save_ai_inpaint", { request });
}

export async function pickDocumentFiles(): Promise<string[]> {
  const selected = await open({
    multiple: true,
    title: "Selecionar documentos",
    filters: [
      {
        name: "Documentos suportados",
        extensions: [
          "pdf",
          "docx",
          "doc",
          "pptx",
          "ppt",
          "xlsx",
          "xls",
          "odt",
          "ods",
          "odp",
          "rtf",
          "md",
          "markdown",
          "html",
          "htm",
          "txt",
        ],
      },
    ],
  });
  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function getDocumentEngines(): Promise<DocEnginesStatus> {
  return invoke<DocEnginesStatus>("get_document_engines");
}

export async function inspectDocuments(paths: string[]): Promise<DocInfo[]> {
  return invoke<DocInfo[]>("inspect_documents", { paths });
}

export async function convertDocumentsBatch(
  request: DocConvertBatchRequest
): Promise<BatchReport> {
  return invoke<BatchReport>("convert_documents_batch", { request });
}

export async function imagesToPdf(
  request: ImagesToPdfRequest
): Promise<FileProcessResult> {
  return invoke<FileProcessResult>("images_to_pdf", { request });
}

export async function mergePdfs(
  request: MergePdfsRequest
): Promise<FileProcessResult> {
  return invoke<FileProcessResult>("merge_pdfs", { request });
}

export async function splitPdf(request: SplitPdfRequest): Promise<BatchReport> {
  return invoke<BatchReport>("split_pdf", { request });
}

export async function installLibreOfficeEngine(): Promise<string> {
  return invoke<string>("install_libreoffice_engine");
}

// === LOGS LOCAIS & DIAGNÓSTICO ===

export async function getAppLogs(limit = 200): Promise<LogEntry[]> {
  return invoke<LogEntry[]>("get_app_logs", { limit });
}

export async function clearAppLogs(): Promise<void> {
  return invoke<void>("clear_app_logs");
}

export async function getLogsFolder(): Promise<string> {
  return invoke<string>("get_logs_folder");
}

export async function exportDiagnosticLogs(): Promise<string | null> {
  const target = await save({
    title: "Exportar Relatório de Logs do Cobalt Studio",
    defaultPath: "cobalt-studio-diagnostico.txt",
    filters: [{ name: "Relatório de Logs", extensions: ["txt", "log"] }],
  });
  if (!target) return null;
  return invoke<string>("export_diagnostic_logs", { outputPath: target });
}
