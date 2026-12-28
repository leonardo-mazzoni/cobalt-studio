mod commands;
mod engines;
mod security;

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
        ])
        .run(tauri::generate_context!())
        .expect("erro ao inicializar Cobalt Studio");
}
