use crate::engines::image_engine::{
    inspect_single_image, run_convert_batch, BatchReport, ConvertBatchRequest, ImageInfo,
};
use crate::engines::product_std::{
    preview_product, run_standardize_batch, ProductPresetConfig, ProductPreviewResult,
    StandardizeBatchRequest,
};
use crate::security::{MAX_DECODE_ALLOC_BYTES, MAX_IMAGE_DIMENSION, MAX_INPUT_FILE_BYTES};
use rayon::prelude::*;
use serde::Serialize;
use tauri::AppHandle;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemSecurityInfo {
    pub app_name: String,
    pub version: String,
    pub cpu_threads: usize,
    pub offline_mode: bool,
    pub exif_sanitization: bool,
    pub atomic_writes: bool,
    pub max_file_mb: u64,
    pub max_dimension_px: u32,
    pub max_decode_ram_mb: u64,
}

#[tauri::command]
pub async fn inspect_images(paths: Vec<String>) -> Result<Vec<ImageInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let results: Vec<ImageInfo> = paths
            .par_iter()
            .filter_map(|p| inspect_single_image(p).ok())
            .collect();
        Ok(results)
    })
    .await
    .map_err(|e| format!("Falha na thread de inspeção: {}", e))?
}

#[tauri::command]
pub async fn convert_images_batch(
    request: ConvertBatchRequest,
    app: AppHandle,
) -> Result<BatchReport, String> {
    tauri::async_runtime::spawn_blocking(move || run_convert_batch(request, &app))
        .await
        .map_err(|e| format!("Falha na fila de conversão: {}", e))?
}

#[tauri::command]
pub async fn preview_product_standard(
    path: String,
    config: ProductPresetConfig,
) -> Result<ProductPreviewResult, String> {
    tauri::async_runtime::spawn_blocking(move || preview_product(&path, &config))
        .await
        .map_err(|e| format!("Falha na pré-visualização: {}", e))?
}

#[tauri::command]
pub async fn standardize_products_batch(
    request: StandardizeBatchRequest,
    app: AppHandle,
) -> Result<BatchReport, String> {
    tauri::async_runtime::spawn_blocking(move || run_standardize_batch(request, &app))
        .await
        .map_err(|e| format!("Falha na fila de padronização: {}", e))?
}

#[tauri::command]
pub fn get_system_security_info(app: AppHandle) -> SystemSecurityInfo {
    SystemSecurityInfo {
        app_name: "Cobalt Studio".to_string(),
        version: app.package_info().version.to_string(),
        cpu_threads: rayon::current_num_threads(),
        offline_mode: true,
        exif_sanitization: true,
        atomic_writes: true,
        max_file_mb: MAX_INPUT_FILE_BYTES / (1024 * 1024),
        max_dimension_px: MAX_IMAGE_DIMENSION,
        max_decode_ram_mb: MAX_DECODE_ALLOC_BYTES / (1024 * 1024),
    }
}
