use crate::engines::image_engine::{
    inspect_single_image, run_convert_batch, BatchReport, ConvertBatchRequest, ImageInfo,
};
use crate::engines::onnx_ai::{
    get_ai_runtime_status, preview_remove_background, preview_upscale_2x, run_remove_bg_batch,
    run_upscale_batch, unload_active_model, AiPreviewResult, AiRuntimeStatus,
    RemoveBgBatchRequest, RemoveBgOptions, UpscaleBatchRequest, UpscaleOptions,
};
use crate::engines::product_std::{
    preview_product, run_standardize_batch, ProductPresetConfig, ProductPreviewResult,
    StandardizeBatchRequest,
};
use crate::models::manager::{delete_model, download_model, list_models_status, ModelStatus};
use crate::security::{MAX_DECODE_ALLOC_BYTES, MAX_IMAGE_DIMENSION, MAX_INPUT_FILE_BYTES};
use crate::updater::{
    check_update_by_channel, install_pending_channel_update, ChannelUpdateInfo,
};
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

// === FASE 2: IA LOCAL (ONNX RUNTIME DIRECTML / CPU) ===

#[tauri::command]
pub fn list_ai_models() -> Result<Vec<ModelStatus>, String> {
    list_models_status()
}

#[tauri::command]
pub async fn download_ai_model(model_id: String, app: AppHandle) -> Result<ModelStatus, String> {
    download_model(&model_id, &app).await
}

#[tauri::command]
pub fn delete_ai_model(model_id: String) -> Result<(), String> {
    // Se o modelo excluído estiver ativo na VRAM, descarrega antes
    let status = get_ai_runtime_status();
    if status.active_model_id.as_deref() == Some(model_id.as_str()) {
        let _ = unload_active_model();
    }
    delete_model(&model_id)
}

#[tauri::command]
pub fn get_ai_status() -> AiRuntimeStatus {
    get_ai_runtime_status()
}

#[tauri::command]
pub fn unload_ai_model() -> Result<(), String> {
    unload_active_model()
}

#[tauri::command]
pub async fn preview_ai_remove_bg(
    path: String,
    options: RemoveBgOptions,
) -> Result<AiPreviewResult, String> {
    tauri::async_runtime::spawn_blocking(move || preview_remove_background(&path, &options))
        .await
        .map_err(|e| format!("Falha na inferência de remoção de fundo: {}", e))?
}

#[tauri::command]
pub async fn run_ai_remove_bg_batch(
    request: RemoveBgBatchRequest,
    app: AppHandle,
) -> Result<BatchReport, String> {
    tauri::async_runtime::spawn_blocking(move || run_remove_bg_batch(request, &app))
        .await
        .map_err(|e| format!("Falha no lote de remoção de fundo: {}", e))?
}

#[tauri::command]
pub async fn preview_ai_upscale(
    path: String,
    options: UpscaleOptions,
) -> Result<AiPreviewResult, String> {
    tauri::async_runtime::spawn_blocking(move || preview_upscale_2x(&path, &options))
        .await
        .map_err(|e| format!("Falha na inferência de upscaling: {}", e))?
}

#[tauri::command]
pub async fn run_ai_upscale_batch(
    request: UpscaleBatchRequest,
    app: AppHandle,
) -> Result<BatchReport, String> {
    tauri::async_runtime::spawn_blocking(move || run_upscale_batch(request, &app))
        .await
        .map_err(|e| format!("Falha no lote de upscaling: {}", e))?
}

// === HOTFIX v0.2.1: AUTO-UPDATER COM SELETOR DE CANAL (ESTÁVEL / BETA) ===

#[tauri::command]
pub async fn check_channel_update(
    channel: String,
    allow_channel_switch: bool,
    app: AppHandle,
) -> Result<ChannelUpdateInfo, String> {
    check_update_by_channel(&channel, allow_channel_switch, &app).await
}

#[tauri::command]
pub async fn install_pending_update(app: AppHandle) -> Result<(), String> {
    install_pending_channel_update(&app).await
}
