mod commands;
mod engines;
mod logger;
mod models;
mod security;
mod updater;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            commands::inspect_images,
            commands::convert_images_batch,
            commands::preview_product_standard,
            commands::standardize_products_batch,
            commands::get_system_security_info,
            commands::list_ai_models,
            commands::download_ai_model,
            commands::delete_ai_model,
            commands::get_ai_status,
            commands::unload_ai_model,
            commands::get_editor_preview,
            commands::preview_ai_remove_bg,
            commands::export_ai_refined_cutout,
            commands::run_ai_remove_bg_batch,
            commands::preview_ai_upscale,
            commands::run_ai_upscale_batch,
            commands::preview_ai_inpaint,
            commands::save_ai_inpaint,
            commands::get_document_engines,
            commands::inspect_documents,
            commands::convert_documents_batch,
            commands::images_to_pdf,
            commands::merge_pdfs,
            commands::split_pdf,
            commands::install_libreoffice_engine,
            commands::check_channel_update,
            commands::install_pending_update,
            commands::get_app_logs,
            commands::clear_app_logs,
            commands::export_diagnostic_logs,
            commands::get_logs_folder,
        ])
        .run(tauri::generate_context!())
        .expect("erro ao inicializar Cobalt Studio");
}
