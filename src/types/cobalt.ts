export type ActiveTab = "converter" | "standardizer" | "ai-studio" | "documents" | "security";

export type UpdateChannel = "stable" | "beta";

export interface ChannelUpdateInfo {
  available: boolean;
  currentVersion: string;
  targetVersion: string | null;
  channel: UpdateChannel;
  isPrerelease: boolean;
  isDowngrade: boolean;
  notes: string | null;
  pubDate: string | null;
}

export interface UpdateDownloadProgress {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  stage: "downloading" | "finished" | string;
}

export interface DocEnginesStatus {
  rustNativePdf: boolean;
  edgeHeadlessAvailable: boolean;
  edgePath: string | null;
  libreofficeAvailable: boolean;
  libreofficePath: string | null;
  msWordAvailable: boolean;
  msWordPath: string | null;
  pandocAvailable: boolean;
  pandocPath: string | null;
  highFidelityPdfToDocx: boolean;
}

export interface LogEntry {
  timestamp: string;
  level: "INFO" | "WARN" | "ERROR" | string;
  module: string;
  message: string;
  details: string | null;
}

export interface DocInfo {
  path: string;
  fileName: string;
  format: string;
  sizeBytes: number;
  pageCount: number | null;
  sha256Short: string;
}

export interface DocConvertBatchRequest {
  inputPaths: string[];
  outputDir: string;
  targetFormat: "pdf" | "docx" | "html" | "txt" | "md";
  overwriteExisting: boolean;
}

export interface ImagesToPdfRequest {
  inputPaths: string[];
  outputDir: string;
  outputName: string;
  pageMode: "a4" | "fit";
  overwriteExisting: boolean;
}

export interface MergePdfsRequest {
  inputPaths: string[];
  outputDir: string;
  outputName: string;
  overwriteExisting: boolean;
}

export interface SplitPdfRequest {
  inputPath: string;
  outputDir: string;
  pageRanges: string;
  overwriteExisting: boolean;
}

export interface SaveInpaintRequest {
  path: string;
  maskPngBase64: string;
  outputDir: string;
  options: {
    preferGpu: boolean;
    outputFormat: "png" | "webp" | "jpg";
    quality: number;
    overwriteExisting: boolean;
  };
}

export interface ModelStatus {
  id: string;
  name: string;
  category: "background_removal" | "upscale" | string;
  description: string;
  license: string;
  vramEstimate: string;
  approxMb: number;
  installed: boolean;
  installedBytes: number;
  localPath: string | null;
  sha256Short: string;
  recommended: boolean;
}

export interface ModelDownloadProgress {
  modelId: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  stage: "downloading" | "verifying" | "done" | "error" | string;
}

export interface AiRuntimeStatus {
  activeModelId: string | null;
  activeProvider: string | null;
  directmlAvailable: boolean;
  modelsDirectory: string;
}

export interface RemoveBgOptions {
  modelId: string;
  preferGpu: boolean;
  defringe: boolean;
  edgeSoftness: number;
  outputFormat: "png" | "webp" | "jpg";
  quality: number;
  solidBgHex: string | null;
  applyProductPreset: ProductPresetConfig | null;
  overwriteExisting: boolean;
}

export interface RemoveBgBatchRequest {
  inputPaths: string[];
  outputDir: string;
  options: RemoveBgOptions;
}

export interface AiPreviewResult {
  beforeDataUrl: string;
  afterDataUrl: string;
  maskDataUrl: string | null;
  providerUsed: string;
  inferenceMs: number;
  originalWidth: number;
  originalHeight: number;
  outputWidth: number;
  outputHeight: number;
}

export interface EditorImagePreview {
  dataUrl: string;
  width: number;
  height: number;
}

export interface ExportRefinedCutoutRequest {
  path: string;
  editedMaskPngBase64: string;
  outputDir: string;
  options: RemoveBgOptions;
}

export interface UpscaleOptions {
  modelId: string;
  preferGpu: boolean;
  outputFormat: "png" | "webp" | "jpg";
  quality: number;
  overwriteExisting: boolean;
}

export interface UpscaleBatchRequest {
  inputPaths: string[];
  outputDir: string;
  options: UpscaleOptions;
}

export interface ImageInfo {
  path: string;
  fileName: string;
  format: string;
  width: number;
  height: number;
  sizeBytes: number;
  hasAlpha: boolean;
  thumbnailDataUrl: string;
  sha256Short: string;
}

export interface ConvertBatchRequest {
  inputPaths: string[];
  outputDir: string;
  targetFormat: string;
  quality: number;
  pngCompression: "fast" | "default" | "best";
  resizeEnabled: boolean;
  maxWidth: number | null;
  maxHeight: number | null;
  jpegBgColor: string;
  overwriteExisting: boolean;
  nameSuffix: string;
}

export interface ProductPresetConfig {
  canvasWidth: number;
  canvasHeight: number;
  paddingPercent: number;
  autoCrop: boolean;
  trimSolidBg: boolean;
  trimTolerance: number;
  backgroundMode: "transparent" | "solid" | "gradient";
  backgroundColor: string;
  backgroundColorEnd: string;
  addShadow: boolean;
  shadowOpacity: number;
  shadowBlur: number;
  shadowOffsetY: number;
  outputFormat: "png" | "jpg" | "webp" | "ico";
  quality: number;
  filenamePrefix: string;
  overwriteExisting: boolean;
}

export interface StandardizeBatchRequest {
  inputPaths: string[];
  outputDir: string;
  config: ProductPresetConfig;
}

export interface ProductPreviewResult {
  previewDataUrl: string;
  originalWidth: number;
  originalHeight: number;
  croppedWidth: number;
  croppedHeight: number;
  finalWidth: number;
  finalHeight: number;
}

export interface FileProcessResult {
  inputPath: string;
  outputPath: string | null;
  inputBytes: number;
  outputBytes: number;
  width: number;
  height: number;
  sha256: string | null;
  success: boolean;
  error: string | null;
}

export interface BatchReport {
  total: number;
  succeeded: number;
  failed: number;
  totalInputBytes: number;
  totalOutputBytes: number;
  outputDir: string;
  items: FileProcessResult[];
}

export interface BatchProgressEvent {
  mode: string;
  completed: number;
  total: number;
  currentFile: string;
}

export interface SystemSecurityInfo {
  appName: string;
  version: string;
  cpuThreads: number;
  offlineMode: boolean;
  exifSanitization: boolean;
  atomicWrites: boolean;
  maxFileMb: number;
  maxDimensionPx: number;
  maxDecodeRamMb: number;
}

export interface NamedProductPreset {
  id: string;
  name: string;
  tag: string;
  builtIn?: boolean;
  config: ProductPresetConfig;
}

export const BUILTIN_PRODUCT_PRESETS: NamedProductPreset[] = [
  {
    id: "ml-shopee",
    name: "Mercado Livre / Shopee",
    tag: "1200×1200 • Branco",
    builtIn: true,
    config: {
      canvasWidth: 1200,
      canvasHeight: 1200,
      paddingPercent: 10,
      autoCrop: true,
      trimSolidBg: true,
      trimTolerance: 16,
      backgroundMode: "solid",
      backgroundColor: "#FFFFFF",
      backgroundColorEnd: "#F1F5F9",
      addShadow: true,
      shadowOpacity: 0.16,
      shadowBlur: 16,
      shadowOffsetY: 12,
      outputFormat: "jpg",
      quality: 92,
      filenamePrefix: "produto",
      overwriteExisting: false,
    },
  },
  {
    id: "shopify-webp",
    name: "Shopify / Loja Web",
    tag: "1600×1600 • Transparente",
    builtIn: true,
    config: {
      canvasWidth: 1600,
      canvasHeight: 1600,
      paddingPercent: 8,
      autoCrop: true,
      trimSolidBg: false,
      trimTolerance: 15,
      backgroundMode: "transparent",
      backgroundColor: "#FFFFFF",
      backgroundColorEnd: "#E2E8F0",
      addShadow: false,
      shadowOpacity: 0.2,
      shadowBlur: 18,
      shadowOffsetY: 14,
      outputFormat: "webp",
      quality: 90,
      filenamePrefix: "catalogo",
      overwriteExisting: false,
    },
  },
  {
    id: "insta-4-5",
    name: "Instagram / Catálogo 4:5",
    tag: "1080×1350 • Gradiente",
    builtIn: true,
    config: {
      canvasWidth: 1080,
      canvasHeight: 1350,
      paddingPercent: 11,
      autoCrop: true,
      trimSolidBg: true,
      trimTolerance: 16,
      backgroundMode: "gradient",
      backgroundColor: "#FFFFFF",
      backgroundColorEnd: "#E2E8F0",
      addShadow: true,
      shadowOpacity: 0.22,
      shadowBlur: 20,
      shadowOffsetY: 16,
      outputFormat: "jpg",
      quality: 92,
      filenamePrefix: "post",
      overwriteExisting: false,
    },
  },
  {
    id: "web-dark-hero",
    name: "Site Dark / Showcase",
    tag: "1920×1080 • Obsidian",
    builtIn: true,
    config: {
      canvasWidth: 1920,
      canvasHeight: 1080,
      paddingPercent: 12,
      autoCrop: true,
      trimSolidBg: false,
      trimTolerance: 15,
      backgroundMode: "gradient",
      backgroundColor: "#111520",
      backgroundColorEnd: "#090B10",
      addShadow: true,
      shadowOpacity: 0.45,
      shadowBlur: 26,
      shadowOffsetY: 18,
      outputFormat: "webp",
      quality: 92,
      filenamePrefix: "hero",
      overwriteExisting: false,
    },
  },
  {
    id: "favicon-ico",
    name: "Favicon / Ícone App",
    tag: "256×256 • ICO",
    builtIn: true,
    config: {
      canvasWidth: 256,
      canvasHeight: 256,
      paddingPercent: 6,
      autoCrop: true,
      trimSolidBg: false,
      trimTolerance: 15,
      backgroundMode: "transparent",
      backgroundColor: "#090B10",
      backgroundColorEnd: "#111520",
      addShadow: false,
      shadowOpacity: 0.2,
      shadowBlur: 8,
      shadowOffsetY: 4,
      outputFormat: "ico",
      quality: 100,
      filenamePrefix: "icon",
      overwriteExisting: false,
    },
  },
];

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}
