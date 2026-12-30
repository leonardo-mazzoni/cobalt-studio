use crate::engines::doc_engine::{
    get_doc_engines_status, inspect_single_document, launch_libreoffice_install,
    run_convert_documents_batch, run_images_to_pdf, run_merge_pdfs, run_split_pdf,
    DocConvertBatchRequest, DocEnginesStatus, DocInfo, ImagesToPdfRequest, MergePdfsRequest,
    SplitPdfRequest,
};
use crate::engines::image_engine::{
    inspect_single_image, run_convert_batch, BatchReport, ConvertBatchRequest, FileProcessResult,
    ImageInfo,
};
use crate::engines::onnx_ai::{
    export_refined_cutout, get_ai_runtime_status, get_editor_image_preview, is_directml_available,
    preview_inpaint_lama, preview_remove_background, preview_upscale_2x, run_remove_bg_batch,
    run_upscale_batch, save_inpaint_lama, unload_active_model, AiPreviewResult, AiRuntimeStatus,
    EditorImagePreview, ExportRefinedCutoutRequest, RemoveBgBatchRequest, RemoveBgOptions,
    SaveInpaintRequest, UpscaleBatchRequest, UpscaleOptions,
};
use crate::engines::product_std::{
    preview_product, run_standardize_batch, ProductPresetConfig, ProductPreviewResult,
    StandardizeBatchRequest,
};
use crate::logger::{self, LogEntry};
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
pub async fn get_editor_preview(path: String) -> Result<EditorImagePreview, String> {
    tauri::async_runtime::spawn_blocking(move || get_editor_image_preview(&path))
        .await
        .map_err(|e| format!("Falha ao carregar imagem para edição: {}", e))?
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
pub async fn export_ai_refined_cutout(
    request: ExportRefinedCutoutRequest,
) -> Result<FileProcessResult, String> {
    tauri::async_runtime::spawn_blocking(move || export_refined_cutout(request))
        .await
        .map_err(|e| format!("Falha ao exportar recorte refinado: {}", e))?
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

// === FASE 3 (BETA): BORRACHA MÁGICA (LAMA) + DOCUMENTOS & PDF ===

#[tauri::command]
pub async fn preview_ai_inpaint(
    path: String,
    mask_png_base64: String,
    prefer_gpu: bool,
) -> Result<AiPreviewResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        preview_inpaint_lama(&path, &mask_png_base64, prefer_gpu)
    })
    .await
    .map_err(|e| format!("Falha na Borracha Mágica (LaMa): {}", e))?
}

#[tauri::command]
pub async fn save_ai_inpaint(request: SaveInpaintRequest) -> Result<FileProcessResult, String> {
    tauri::async_runtime::spawn_blocking(move || save_inpaint_lama(request))
        .await
        .map_err(|e| format!("Falha ao salvar imagem limpa: {}", e))?
}

#[tauri::command]
pub fn get_document_engines() -> DocEnginesStatus {
    get_doc_engines_status()
}

#[tauri::command]
pub async fn inspect_documents(paths: Vec<String>) -> Result<Vec<DocInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let results: Vec<DocInfo> = paths
            .par_iter()
            .filter_map(|p| inspect_single_document(p).ok())
            .collect();
        Ok(results)
    })
    .await
    .map_err(|e| format!("Falha ao inspecionar documentos: {}", e))?
}

#[tauri::command]
pub async fn convert_documents_batch(
    request: DocConvertBatchRequest,
    app: AppHandle,
) -> Result<BatchReport, String> {
    tauri::async_runtime::spawn_blocking(move || run_convert_documents_batch(request, &app))
        .await
        .map_err(|e| format!("Falha na conversão de documentos: {}", e))?
}

#[tauri::command]
pub async fn images_to_pdf(request: ImagesToPdfRequest) -> Result<FileProcessResult, String> {
    tauri::async_runtime::spawn_blocking(move || run_images_to_pdf(request))
        .await
        .map_err(|e| format!("Falha ao gerar PDF de imagens: {}", e))?
}

#[tauri::command]
pub async fn merge_pdfs(request: MergePdfsRequest) -> Result<FileProcessResult, String> {
    tauri::async_runtime::spawn_blocking(move || run_merge_pdfs(request))
        .await
        .map_err(|e| format!("Falha ao juntar PDFs: {}", e))?
}

#[tauri::command]
pub async fn split_pdf(request: SplitPdfRequest) -> Result<BatchReport, String> {
    tauri::async_runtime::spawn_blocking(move || run_split_pdf(request))
        .await
        .map_err(|e| format!("Falha ao dividir PDF: {}", e))?
}

#[tauri::command]
pub fn install_libreoffice_engine() -> Result<String, String> {
    launch_libreoffice_install()
}

// === LOGS LOCAIS & DIAGNÓSTICO EXPORTÁVEL ===

#[tauri::command]
pub fn get_app_logs(limit: Option<usize>) -> Result<Vec<LogEntry>, String> {
    logger::read_recent_logs(limit.unwrap_or(200).clamp(10, 1000))
}

#[tauri::command]
pub fn clear_app_logs() -> Result<(), String> {
    logger::clear_logs()
}

#[tauri::command]
pub fn get_logs_folder() -> Result<String, String> {
    logger::logs_dir().map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
pub fn export_diagnostic_logs(output_path: String, app: AppHandle) -> Result<String, String> {
    let eng = get_doc_engines_status();
    let doc_summary = format!(
        "RustPDF=OK | Edge={} | LibreOffice={} | MSWord={} | Pandoc={}",
        eng.edge_headless_available,
        eng.libreoffice_available,
        eng.ms_word_available,
        eng.pandoc_available
    );
    let report = logger::format_diagnostic_report(
        &app.package_info().version.to_string(),
        rayon::current_num_threads(),
        is_directml_available(),
        &doc_summary,
    )?;

    let target = std::path::PathBuf::from(output_path.trim());
    crate::security::atomic_write_bytes(&target, report.as_bytes())?;
    logger::log_info(
        "logger::export",
        "Relatório de diagnóstico exportado com sucesso.",
        Some(&format!("destino={}", target.display())),
    );
    Ok(target.to_string_lossy().to_string())
}

// === HOTFIX v0.2.1 SINCRONIZADA: SELETOR DE CANAL ESTÁVEL / BETA ===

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
