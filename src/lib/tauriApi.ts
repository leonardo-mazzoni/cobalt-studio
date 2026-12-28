import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { openPath } from "@tauri-apps/plugin-opener";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import type {
  BatchReport,
  ConvertBatchRequest,
  ImageInfo,
  ProductPresetConfig,
  ProductPreviewResult,
  StandardizeBatchRequest,
  SystemSecurityInfo,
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

export async function checkForGitHubUpdate(): Promise<Update | null> {
  return check();
}

export async function relaunchApp(): Promise<void> {
  await relaunch();
}
