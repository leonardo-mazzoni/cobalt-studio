use crate::engines::image_engine::{
    decode_image_safe, encode_image_bytes, make_preview_data_url, parse_hex_rgb,
    BatchProgressEvent, BatchReport, FileProcessResult,
};
use crate::engines::product_std::{render_standardized_image, ProductPresetConfig};
use crate::logger;
use crate::models::manager::{find_model_spec, get_installed_model_path, models_dir};
use crate::security::{
    atomic_write_bytes, resolve_safe_output_path, sha256_hex, validate_input_file,
    validate_output_dir,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use half::f16;
use image::imageops::{self, FilterType};
use image::{DynamicImage, GrayImage, Luma, Rgba, RgbaImage};
use ort::environment::Environment;
use ort::ep;
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::{Tensor, TensorElementType, ValueType};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;
use tauri::{AppHandle, Emitter};

const IMAGENET_MEAN: [f32; 3] = [0.485, 0.456, 0.406];
const IMAGENET_STD: [f32; 3] = [0.229, 0.224, 0.225];
const SEG_SIZE: u32 = 1024;

struct CachedSession {
    model_id: String,
    prefer_gpu: bool,
    provider_label: String,
    session: Session,
}

static ORT_ENV: OnceLock<Result<Environment, String>> = OnceLock::new();
static ACTIVE_SESSION: OnceLock<Mutex<Option<CachedSession>>> = OnceLock::new();

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRuntimeStatus {
    pub active_model_id: Option<String>,
    pub active_provider: Option<String>,
    pub directml_available: bool,
    pub models_directory: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveBgOptions {
    pub model_id: String,
    pub prefer_gpu: bool,
    pub defringe: bool,
    pub edge_softness: f32, // 0.0 (nítido) a 1.0 (suave)
    pub output_format: String, // "png" | "webp" | "jpg"
    pub quality: u8,
    pub solid_bg_hex: Option<String>,
    pub apply_product_preset: Option<ProductPresetConfig>,
    pub overwrite_existing: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveBgBatchRequest {
    pub input_paths: Vec<String>,
    pub output_dir: String,
    pub options: RemoveBgOptions,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiPreviewResult {
    pub before_data_url: String,
    pub after_data_url: String,
    pub mask_data_url: Option<String>,
    pub provider_used: String,
    pub inference_ms: u64,
    pub original_width: u32,
    pub original_height: u32,
    pub output_width: u32,
    pub output_height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorImagePreview {
    pub data_url: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRefinedCutoutRequest {
    pub path: String,
    pub edited_mask_png_base64: String,
    pub output_dir: String,
    pub options: RemoveBgOptions,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpscaleOptions {
    pub model_id: String,
    pub prefer_gpu: bool,
    pub output_format: String,
    pub quality: u8,
    pub overwrite_existing: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpscaleBatchRequest {
    pub input_paths: Vec<String>,
    pub output_dir: String,
    pub options: UpscaleOptions,
}

fn get_env() -> Result<&'static Environment, String> {
    let res = ORT_ENV.get_or_init(|| {
        ort::init()
            .with_name("CobaltStudio")
            .build()
            .map_err(|e| format!("Falha ao inicializar ONNX Runtime: {}", e))
    });
    res.as_ref().map_err(|e| e.clone())
}

fn session_store() -> &'static Mutex<Option<CachedSession>> {
    ACTIVE_SESSION.get_or_init(|| Mutex::new(None))
}

pub fn is_directml_available() -> bool {
    #[cfg(target_os = "windows")]
    {
        Path::new("C:\\Windows\\System32\\DirectML.dll").exists()
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

pub fn get_ai_runtime_status() -> AiRuntimeStatus {
    let guard = session_store().lock().ok();
    let (active_model_id, active_provider) = match guard.as_deref().and_then(|o| o.as_ref()) {
        Some(s) => (Some(s.model_id.clone()), Some(s.provider_label.clone())),
        None => (None, None),
    };

    let dir_str = models_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    AiRuntimeStatus {
        active_model_id,
        active_provider,
        directml_available: is_directml_available(),
        models_directory: dir_str,
    }
}

pub fn unload_active_model() -> Result<(), String> {
    let mut guard = session_store()
        .lock()
        .map_err(|_| "Falha ao acessar cache da sessão ONNX.".to_string())?;
    if let Some(ref s) = *guard {
        logger::log_info(
            "onnx_ai::vram",
            &format!("Modelo '{}' descarregado da memória.", s.model_id),
            Some(&format!("provider={}", s.provider_label)),
        );
    }
    *guard = None;
    Ok(())
}

fn build_session_for_model(
    model_id: &str,
    prefer_gpu: bool,
) -> Result<(Session, String), String> {
    let env = get_env()?;
    let model_path = get_installed_model_path(model_id)?;

    // LaMa usa convoluções de Fourier (FFC) com MatMul 5D, que o DirectML não suporta (E_INVALIDARG 0x80070057).
    // Executando direto em CPU multi-core (Ryzen 16 threads) evita falha e roda em ~1-3s sem ocupar VRAM!
    let effective_gpu = prefer_gpu && model_id != "lama-inpaint";

    if effective_gpu && is_directml_available() {
        let dml_attempt = (|| -> ort::Result<Session> {
            Session::builder(env)?
                .with_optimization_level(GraphOptimizationLevel::Level3)?
                .with_execution_providers([ep::DirectML::default()
                    .with_performance_preference(
                        ep::directml::PerformancePreference::HighPerformance,
                    )
                    .build()])?
                .commit_from_file(&model_path)
        })();

        if let Ok(session) = dml_attempt {
            logger::log_info(
                "onnx_ai::session",
                &format!("Sessão ONNX carregada em DirectML (GPU): {}", model_id),
                Some(&format!("arquivo={}", model_path.display())),
            );
            return Ok((session, "DirectML (GPU)".to_string()));
        } else if let Err(e) = dml_attempt {
            logger::log_warn(
                "onnx_ai::session",
                &format!("DirectML indisponível para '{}', alternando para CPU.", model_id),
                Some(&e.to_string()),
            );
        }
    }

    let threads = rayon::current_num_threads().clamp(1, 8);
    let cpu_session = (|| -> ort::Result<Session> {
        Session::builder(env)?
            .with_optimization_level(GraphOptimizationLevel::Level3)?
            .with_intra_threads(threads)?
            .commit_from_file(&model_path)
    })()
    .map_err(|e| {
        let msg = format!("Falha ao carregar modelo ONNX '{}': {}", model_id, e);
        logger::log_error("onnx_ai::session", &msg, Some(&format!("arquivo={}", model_path.display())));
        msg
    })?;

    let label = if model_id == "lama-inpaint" {
        format!("CPU Multi-core ({} threads • FFC seguro)", threads)
    } else if prefer_gpu {
        "CPU (fallback automático)".to_string()
    } else {
        "CPU".to_string()
    };
    Ok((cpu_session, label))
}

fn with_session<F, R>(model_id: &str, prefer_gpu: bool, f: F) -> Result<(R, String), String>
where
    F: FnOnce(&mut Session) -> Result<R, String>,
{
    let mut guard = session_store()
        .lock()
        .map_err(|_| "Motor de IA ocupado ou bloqueado.".to_string())?;

    let needs_reload = match guard.as_ref() {
        Some(cached) => cached.model_id != model_id || cached.prefer_gpu != prefer_gpu,
        None => true,
    };

    if needs_reload {
        // Libera primeiro a sessão anterior para zerar a VRAM antes de carregar o novo modelo
        *guard = None;
        let (session, provider_label) = build_session_for_model(model_id, prefer_gpu)?;
        *guard = Some(CachedSession {
            model_id: model_id.to_string(),
            prefer_gpu,
            provider_label,
            session,
        });
    }

    let cached = guard
        .as_mut()
        .ok_or_else(|| "Sessão ONNX indisponível.".to_string())?;
    let provider = cached.provider_label.clone();
    let result = f(&mut cached.session)?;
    Ok((result, provider))
}

fn input_is_fp16(session: &Session) -> bool {
    match session.inputs().first().map(|o| o.dtype()) {
        Some(ValueType::Tensor {
            ty: TensorElementType::Float16,
            ..
        }) => true,
        _ => false,
    }
}

fn output_is_fp16(session: &Session) -> bool {
    match session.outputs().first().map(|o| o.dtype()) {
        Some(ValueType::Tensor {
            ty: TensorElementType::Float16,
            ..
        }) => true,
        _ => false,
    }
}

fn run_single_tensor_4d(
    session: &mut Session,
    shape: [usize; 4],
    data_f32: Vec<f32>,
) -> Result<(Vec<usize>, Vec<f32>), String> {
    let in_fp16 = input_is_fp16(session);
    let out_fp16 = output_is_fp16(session);

    let outputs = if in_fp16 {
        let data_f16: Vec<f16> = data_f32.into_iter().map(f16::from_f32).collect();
        let tensor = Tensor::from_array((shape, data_f16))
            .map_err(|e| format!("Erro ao criar tensor FP16: {}", e))?;
        session
            .run(ort::inputs![tensor])
            .map_err(|e| format!("Falha na inferência ONNX (FP16): {}", e))?
    } else {
        let tensor = Tensor::from_array((shape, data_f32))
            .map_err(|e| format!("Erro ao criar tensor FP32: {}", e))?;
        session
            .run(ort::inputs![tensor])
            .map_err(|e| format!("Falha na inferência ONNX (FP32): {}", e))?
    };

    if outputs.len() == 0 {
        return Err("O modelo ONNX não retornou nenhum tensor de saída.".to_string());
    }

    if out_fp16 {
        let (out_shape, slice) = outputs[0]
            .try_extract_tensor::<f16>()
            .map_err(|e| format!("Erro ao extrair tensor FP16 de saída: {}", e))?;
        let dims: Vec<usize> = out_shape.iter().map(|&d| d as usize).collect();
        let vals: Vec<f32> = slice.iter().map(|v| v.to_f32()).collect();
        Ok((dims, vals))
    } else {
        let (out_shape, slice) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("Erro ao extrair tensor FP32 de saída: {}", e))?;
        let dims: Vec<usize> = out_shape.iter().map(|&d| d as usize).collect();
        let vals: Vec<f32> = slice.to_vec();
        Ok((dims, vals))
    }
}

/// Remove halos coloridos de borda nas regiões semi-transparentes (defringe suave)
fn defringe_edges(rgba: &mut RgbaImage) {
    let (w, h) = rgba.dimensions();
    if w < 3 || h < 3 {
        return;
    }
    let snapshot = rgba.clone();

    for y in 1..(h - 1) {
        for x in 1..(w - 1) {
            let p = snapshot.get_pixel(x, y);
            let a = p[3];
            if a > 8 && a < 235 {
                let mut r_sum = 0u32;
                let mut g_sum = 0u32;
                let mut b_sum = 0u32;
                let mut count = 0u32;

                for dy in -1i32..=1 {
                    for dx in -1i32..=1 {
                        let np = snapshot.get_pixel((x as i32 + dx) as u32, (y as i32 + dy) as u32);
                        if np[3] >= 240 {
                            r_sum += np[0] as u32;
                            g_sum += np[1] as u32;
                            b_sum += np[2] as u32;
                            count += 1;
                        }
                    }
                }

                if count > 0 {
                    let nr = (r_sum / count) as u8;
                    let ng = (g_sum / count) as u8;
                    let nb = (b_sum / count) as u8;
                    // Mistura suave para neutralizar contaminação da cor do fundo antigo
                    let blend = 0.65_f32;
                    let out_r = (p[0] as f32 * (1.0 - blend) + nr as f32 * blend).round() as u8;
                    let out_g = (p[1] as f32 * (1.0 - blend) + ng as f32 * blend).round() as u8;
                    let out_b = (p[2] as f32 * (1.0 - blend) + nb as f32 * blend).round() as u8;
                    rgba.put_pixel(x, y, Rgba([out_r, out_g, out_b, a]));
                }
            }
        }
    }
}

pub fn remove_background_with_mask(
    src_img: &DynamicImage,
    model_id: &str,
    prefer_gpu: bool,
    defringe: bool,
    edge_softness: f32,
) -> Result<(DynamicImage, GrayImage, String, u64), String> {
    let spec = find_model_spec(model_id)?;
    if spec.category != "background_removal" {
        return Err(format!("O modelo '{}' não é de remoção de fundo.", spec.name));
    }

    let started = Instant::now();
    let orig_rgba = src_img.to_rgba8();
    let (orig_w, orig_h) = orig_rgba.dimensions();

    // Prepara tensor NCHW [1, 3, 1024, 1024] normalizado com ImageNet mean/std
    let resized = imageops::resize(
        &src_img.to_rgb8(),
        SEG_SIZE,
        SEG_SIZE,
        FilterType::Triangle,
    );
    let plane = (SEG_SIZE * SEG_SIZE) as usize;
    let mut input_vec = vec![0.0f32; 3 * plane];

    for y in 0..SEG_SIZE {
        for x in 0..SEG_SIZE {
            let p = resized.get_pixel(x, y);
            let idx = (y * SEG_SIZE + x) as usize;
            input_vec[idx] = ((p[0] as f32 / 255.0) - IMAGENET_MEAN[0]) / IMAGENET_STD[0];
            input_vec[plane + idx] = ((p[1] as f32 / 255.0) - IMAGENET_MEAN[1]) / IMAGENET_STD[1];
            input_vec[2 * plane + idx] =
                ((p[2] as f32 / 255.0) - IMAGENET_MEAN[2]) / IMAGENET_STD[2];
        }
    }

    let ((dims, raw_mask), provider) = with_session(model_id, prefer_gpu, |session| {
        run_single_tensor_4d(
            session,
            [1, 3, SEG_SIZE as usize, SEG_SIZE as usize],
            input_vec,
        )
    })?;

    let mask_h = *dims.get(dims.len().saturating_sub(2)).unwrap_or(&(SEG_SIZE as usize)) as u32;
    let mask_w = *dims.get(dims.len().saturating_sub(1)).unwrap_or(&(SEG_SIZE as usize)) as u32;
    let expected = (mask_w * mask_h) as usize;
    if raw_mask.len() < expected {
        return Err("Saída de máscara ONNX menor que o esperado.".to_string());
    }

    // Detecta automaticamente se a saída são logits (fora de [0,1]) ou probabilidades já em [0,1]
    let mut min_v = f32::INFINITY;
    let mut max_v = f32::NEG_INFINITY;
    for &v in raw_mask.iter().take(expected).step_by(17) {
        if v < min_v { min_v = v; }
        if v > max_v { max_v = v; }
    }
    let apply_sigmoid = min_v < -0.05 || max_v > 1.05;

    let mut mask_img = GrayImage::new(mask_w, mask_h);
    let softness = edge_softness.clamp(0.0, 1.0);
    // Quando edge_softness = 0.0 -> borda mais firme; 1.0 -> transição mais suave
    let gamma = 0.75 + softness * 0.5;

    for y in 0..mask_h {
        for x in 0..mask_w {
            let v = raw_mask[(y * mask_w + x) as usize];
            let prob = if apply_sigmoid {
                1.0 / (1.0 + (-v).exp())
            } else {
                v.clamp(0.0, 1.0)
            };
            let adjusted = if (gamma - 1.0).abs() > 0.02 {
                prob.powf(gamma)
            } else {
                prob
            };
            let a = (adjusted * 255.0).round().clamp(0.0, 255.0) as u8;
            mask_img.put_pixel(x, y, Luma([a]));
        }
    }

    let resized_mask = if mask_w != orig_w || mask_h != orig_h {
        imageops::resize(&mask_img, orig_w, orig_h, FilterType::Triangle)
    } else {
        mask_img
    };

    let mut out_rgba = RgbaImage::new(orig_w, orig_h);
    for (x, y, orig_p) in orig_rgba.enumerate_pixels() {
        let ma = resized_mask.get_pixel(x, y)[0];
        let combined_alpha = ((orig_p[3] as u16 * ma as u16) / 255) as u8;
        out_rgba.put_pixel(x, y, Rgba([orig_p[0], orig_p[1], orig_p[2], combined_alpha]));
    }

    if defringe {
        defringe_edges(&mut out_rgba);
    }

    let elapsed = started.elapsed().as_millis() as u64;
    Ok((DynamicImage::ImageRgba8(out_rgba), resized_mask, provider, elapsed))
}

pub fn remove_background_dynamic(
    src_img: &DynamicImage,
    model_id: &str,
    prefer_gpu: bool,
    defringe: bool,
    edge_softness: f32,
) -> Result<(DynamicImage, String, u64), String> {
    let (cutout, _, provider, elapsed) =
        remove_background_with_mask(src_img, model_id, prefer_gpu, defringe, edge_softness)?;
    Ok((cutout, provider, elapsed))
}

fn compose_bg_result(cutout: DynamicImage, opts: &RemoveBgOptions) -> DynamicImage {
    if let Some(ref preset) = opts.apply_product_preset {
        let (rendered, _) = render_standardized_image(&cutout, preset, None);
        return rendered;
    }

    if let Some(ref hex) = opts.solid_bg_hex {
        let [br, bg, bb] = parse_hex_rgb(hex);
        let rgba = cutout.to_rgba8();
        let (w, h) = rgba.dimensions();
        let mut out = RgbaImage::new(w, h);
        for (x, y, p) in rgba.enumerate_pixels() {
            let a = p[3] as f32 / 255.0;
            let inv = 1.0 - a;
            let r = (p[0] as f32 * a + br as f32 * inv).round() as u8;
            let g = (p[1] as f32 * a + bg as f32 * inv).round() as u8;
            let b = (p[2] as f32 * a + bb as f32 * inv).round() as u8;
            out.put_pixel(x, y, Rgba([r, g, b, 255]));
        }
        return DynamicImage::ImageRgba8(out);
    }

    cutout
}

pub fn get_editor_image_preview(raw_path: &str) -> Result<EditorImagePreview, String> {
    let canonical = validate_input_file(raw_path).map_err(|e| {
        logger::log_error("onnx_ai::editor_preview", &e, Some(raw_path));
        e
    })?;
    let (src_img, _) = decode_image_safe(&canonical).map_err(|e| {
        logger::log_error("onnx_ai::editor_preview", &e, Some(&canonical.display().to_string()));
        e
    })?;
    let (w, h) = (src_img.width(), src_img.height());
    let data_url = make_preview_data_url(&src_img, 1280)?;
    Ok(EditorImagePreview {
        data_url,
        width: w,
        height: h,
    })
}

pub fn preview_remove_background(
    raw_path: &str,
    opts: &RemoveBgOptions,
) -> Result<AiPreviewResult, String> {
    let canonical = validate_input_file(raw_path).map_err(|e| {
        logger::log_error("onnx_ai::remove_bg", &e, Some(raw_path));
        e
    })?;
    let (src_img, _) = decode_image_safe(&canonical).map_err(|e| {
        logger::log_error("onnx_ai::remove_bg", &e, Some(&canonical.display().to_string()));
        e
    })?;
    let (orig_w, orig_h) = (src_img.width(), src_img.height());

    let (cutout, mask_gray, provider, ms) = remove_background_with_mask(
        &src_img,
        &opts.model_id,
        opts.prefer_gpu,
        opts.defringe,
        opts.edge_softness,
    )
    .map_err(|e| {
        logger::log_error(
            "onnx_ai::remove_bg",
            &format!("Falha ao remover fundo com '{}': {}", opts.model_id, e),
            Some(&format!("arquivo={}", canonical.display())),
        );
        e
    })?;

    let final_img = compose_bg_result(cutout, opts);
    let (out_w, out_h) = (final_img.width(), final_img.height());

    // Resolução de preview alta (até 1280px) para edição manual precisa no canvas
    let before_data_url = make_preview_data_url(&src_img, 1280)?;
    let after_data_url = make_preview_data_url(&final_img, 1280)?;
    let mask_data_url = make_preview_data_url(&DynamicImage::ImageLuma8(mask_gray), 1280)?;

    logger::log_info(
        "onnx_ai::remove_bg",
        &format!("Recorte IA concluído em {}ms ({})", ms, provider),
        Some(&format!(
            "modelo={} | {}x{} | arquivo={}",
            opts.model_id,
            orig_w,
            orig_h,
            canonical.display()
        )),
    );

    Ok(AiPreviewResult {
        before_data_url,
        after_data_url,
        mask_data_url: Some(mask_data_url),
        provider_used: provider,
        inference_ms: ms,
        original_width: orig_w,
        original_height: orig_h,
        output_width: out_w,
        output_height: out_h,
    })
}

/// Decodifica máscara grayscale (0..255) editada pelo usuário no canvas interativo,
/// preservando bordas suaves (antialiasing/feather) ao redimensionar para a resolução original.
fn decode_alpha_mask_base64(
    mask_b64: &str,
    target_w: u32,
    target_h: u32,
) -> Result<GrayImage, String> {
    let cleaned = mask_b64
        .split_once(',')
        .map(|(_, data)| data)
        .unwrap_or(mask_b64)
        .trim();

    let raw = BASE64
        .decode(cleaned)
        .map_err(|e| format!("Máscara editada base64 inválida: {}", e))?;

    let mask_dyn = image::load_from_memory(&raw)
        .map_err(|e| format!("Falha ao decodificar PNG da máscara editada: {}", e))?;

    let rgba = mask_dyn.to_rgba8();
    let (mw, mh) = rgba.dimensions();
    let mut gray = GrayImage::new(mw, mh);
    for (x, y, p) in rgba.enumerate_pixels() {
        let lum = ((p[0] as u16 * 77 + p[1] as u16 * 150 + p[2] as u16 * 29) >> 8) as u16;
        let val = ((lum * p[3] as u16) / 255).min(255) as u8;
        gray.put_pixel(x, y, Luma([val]));
    }

    if mw != target_w || mh != target_h {
        Ok(imageops::resize(&gray, target_w, target_h, FilterType::Triangle))
    } else {
        Ok(gray)
    }
}

/// Aplica a máscara refinada manualmente pelo usuário sobre a imagem em resolução 100% original
/// e salva com defringe, fundo sólido/padronizador opcional, escrita atômica e remoção de EXIF.
pub fn export_refined_cutout(req: ExportRefinedCutoutRequest) -> Result<FileProcessResult, String> {
    let canonical = validate_input_file(&req.path).map_err(|e| {
        logger::log_error("onnx_ai::refined_export", &e, Some(&req.path));
        e
    })?;
    let output_dir = validate_output_dir(&req.output_dir).map_err(|e| {
        logger::log_error("onnx_ai::refined_export", &e, Some(&req.output_dir));
        e
    })?;
    let input_bytes = fs::metadata(&canonical).map(|m| m.len()).unwrap_or(0);

    let (src_img, _) = decode_image_safe(&canonical).map_err(|e| {
        logger::log_error(
            "onnx_ai::refined_export",
            &e,
            Some(&canonical.display().to_string()),
        );
        e
    })?;

    let orig_rgba = src_img.to_rgba8();
    let (orig_w, orig_h) = orig_rgba.dimensions();
    let mask = decode_alpha_mask_base64(&req.edited_mask_png_base64, orig_w, orig_h).map_err(|e| {
        logger::log_error("onnx_ai::refined_export", &e, None);
        e
    })?;

    let mut out_rgba = RgbaImage::new(orig_w, orig_h);
    for (x, y, orig_p) in orig_rgba.enumerate_pixels() {
        let ma = mask.get_pixel(x, y)[0];
        let combined_alpha = ((orig_p[3] as u16 * ma as u16) / 255) as u8;
        out_rgba.put_pixel(x, y, Rgba([orig_p[0], orig_p[1], orig_p[2], combined_alpha]));
    }

    if req.options.defringe {
        defringe_edges(&mut out_rgba);
    }

    let final_img = compose_bg_result(DynamicImage::ImageRgba8(out_rgba), &req.options);
    let fmt = req
        .options
        .apply_product_preset
        .as_ref()
        .map(|p| p.output_format.as_str())
        .unwrap_or(req.options.output_format.as_str());
    let quality = req
        .options
        .apply_product_preset
        .as_ref()
        .map(|p| p.quality)
        .unwrap_or(req.options.quality);
    let bg_hex = req.options.solid_bg_hex.as_deref().unwrap_or("#FFFFFF");

    let (encoded, ext, w, h) = encode_image_bytes(&final_img, fmt, quality, "default", bg_hex)
        .map_err(|e| {
            logger::log_error("onnx_ai::refined_export", &e, None);
            e
        })?;

    let orig_stem = canonical
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("imagem");
    let stem = if req.options.apply_product_preset.is_some() {
        format!("{}_recorte_padrao", orig_stem)
    } else {
        format!("{}_sem_fundo_editado", orig_stem)
    };

    let out_path = resolve_safe_output_path(
        &output_dir,
        &stem,
        ext,
        req.options.overwrite_existing,
        &canonical,
    )?;

    let hash = sha256_hex(&encoded);
    let out_bytes = encoded.len() as u64;
    atomic_write_bytes(&out_path, &encoded).map_err(|e| {
        logger::log_error("onnx_ai::refined_export", &e, Some(&out_path.display().to_string()));
        e
    })?;

    logger::log_info(
        "onnx_ai::refined_export",
        &format!("Recorte refinado exportado em resolução total ({}x{}).", w, h),
        Some(&format!(
            "saida={} | bytes={}",
            out_path.display(),
            out_bytes
        )),
    );

    Ok(FileProcessResult {
        input_path: canonical.to_string_lossy().to_string(),
        output_path: Some(out_path.to_string_lossy().to_string()),
        input_bytes,
        output_bytes: out_bytes,
        width: w,
        height: h,
        sha256: Some(hash),
        success: true,
        error: None,
    })
}

pub fn run_remove_bg_batch(
    req: RemoveBgBatchRequest,
    app: &AppHandle,
) -> Result<BatchReport, String> {
    if req.input_paths.is_empty() {
        return Err("Nenhuma imagem na fila para remover fundo.".to_string());
    }
    let output_dir = validate_output_dir(&req.output_dir)?;
    let total = req.input_paths.len();
    let mut items = Vec::with_capacity(total);

    // Processa sequencialmente na GPU para manter o uso de VRAM estável e reaproveitar a sessão ONNX
    for (idx, raw_path) in req.input_paths.iter().enumerate() {
        let res = remove_bg_one(idx + 1, raw_path, &output_dir, &req.options);
        let file_label = Path::new(raw_path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("imagem")
            .to_string();

        let _ = app.emit(
            "cobalt://batch-progress",
            BatchProgressEvent {
                mode: "ai-bg".to_string(),
                completed: idx + 1,
                total,
                current_file: file_label,
            },
        );
        items.push(res);
    }

    let succeeded = items.iter().filter(|i| i.success).count();
    let failed = items.len() - succeeded;
    let total_input_bytes: u64 = items.iter().map(|i| i.input_bytes).sum();
    let total_output_bytes: u64 = items.iter().map(|i| i.output_bytes).sum();

    Ok(BatchReport {
        total,
        succeeded,
        failed,
        total_input_bytes,
        total_output_bytes,
        output_dir: output_dir.to_string_lossy().to_string(),
        items,
    })
}

fn remove_bg_one(
    seq_idx: usize,
    raw_path: &str,
    output_dir: &Path,
    opts: &RemoveBgOptions,
) -> FileProcessResult {
    let canonical = match validate_input_file(raw_path) {
        Ok(p) => p,
        Err(e) => {
            return FileProcessResult {
                input_path: raw_path.to_string(),
                output_path: None,
                input_bytes: 0,
                output_bytes: 0,
                width: 0,
                height: 0,
                sha256: None,
                success: false,
                error: Some(e),
            }
        }
    };

    let input_bytes = fs::metadata(&canonical).map(|m| m.len()).unwrap_or(0);
    let (src_img, _) = match decode_image_safe(&canonical) {
        Ok(v) => v,
        Err(e) => {
            return FileProcessResult {
                input_path: canonical.to_string_lossy().to_string(),
                output_path: None,
                input_bytes,
                output_bytes: 0,
                width: 0,
                height: 0,
                sha256: None,
                success: false,
                error: Some(e),
            }
        }
    };

    let (cutout, _, _) = match remove_background_dynamic(
        &src_img,
        &opts.model_id,
        opts.prefer_gpu,
        opts.defringe,
        opts.edge_softness,
    ) {
        Ok(v) => v,
        Err(e) => {
            return FileProcessResult {
                input_path: canonical.to_string_lossy().to_string(),
                output_path: None,
                input_bytes,
                output_bytes: 0,
                width: 0,
                height: 0,
                sha256: None,
                success: false,
                error: Some(e),
            }
        }
    };

    let final_img = compose_bg_result(cutout, opts);
    let fmt = opts
        .apply_product_preset
        .as_ref()
        .map(|p| p.output_format.as_str())
        .unwrap_or(opts.output_format.as_str());
    let quality = opts
        .apply_product_preset
        .as_ref()
        .map(|p| p.quality)
        .unwrap_or(opts.quality);
    let bg_hex = opts.solid_bg_hex.as_deref().unwrap_or("#FFFFFF");

    let (encoded, ext, w, h) = match encode_image_bytes(&final_img, fmt, quality, "default", bg_hex)
    {
        Ok(v) => v,
        Err(e) => {
            return FileProcessResult {
                input_path: canonical.to_string_lossy().to_string(),
                output_path: None,
                input_bytes,
                output_bytes: 0,
                width: 0,
                height: 0,
                sha256: None,
                success: false,
                error: Some(e),
            }
        }
    };

    let stem = if let Some(ref preset) = opts.apply_product_preset {
        if !preset.filename_prefix.trim().is_empty() {
            format!("{}-{:03}", preset.filename_prefix.trim(), seq_idx)
        } else {
            let orig = canonical.file_stem().and_then(|s| s.to_str()).unwrap_or("produto");
            format!("{}_recorte_padrao", orig)
        }
    } else {
        let orig = canonical.file_stem().and_then(|s| s.to_str()).unwrap_or("imagem");
        format!("{}_sem_fundo", orig)
    };

    let out_path = match resolve_safe_output_path(
        output_dir,
        &stem,
        ext,
        opts.overwrite_existing,
        &canonical,
    ) {
        Ok(p) => p,
        Err(e) => {
            return FileProcessResult {
                input_path: canonical.to_string_lossy().to_string(),
                output_path: None,
                input_bytes,
                output_bytes: 0,
                width: w,
                height: h,
                sha256: None,
                success: false,
                error: Some(e),
            }
        }
    };

    let hash = sha256_hex(&encoded);
    let out_bytes = encoded.len() as u64;

    if let Err(e) = atomic_write_bytes(&out_path, &encoded) {
        return FileProcessResult {
            input_path: canonical.to_string_lossy().to_string(),
            output_path: None,
            input_bytes,
            output_bytes: 0,
            width: w,
            height: h,
            sha256: None,
            success: false,
            error: Some(e),
        };
    }

    FileProcessResult {
        input_path: canonical.to_string_lossy().to_string(),
        output_path: Some(out_path.to_string_lossy().to_string()),
        input_bytes,
        output_bytes: out_bytes,
        width: w,
        height: h,
        sha256: Some(hash),
        success: true,
        error: None,
    }
}

/// Upscaling 2× com Swin2SR processado em blocos (tiling seguro contra estouro de VRAM)
pub fn upscale_image_2x_dynamic(
    src_img: &DynamicImage,
    model_id: &str,
    prefer_gpu: bool,
) -> Result<(DynamicImage, String, u64), String> {
    let spec = find_model_spec(model_id)?;
    if spec.category != "upscale" {
        return Err(format!("O modelo '{}' não é de upscaling.", spec.name));
    }

    let (w, h) = (src_img.width(), src_img.height());
    if w * 2 > 8000 || h * 2 > 8000 {
        return Err(format!(
            "Imagem muito grande para upscale 2× ({}×{} → {}×{} excede limite seguro de 8000px).",
            w,
            h,
            w * 2,
            h * 2
        ));
    }

    let started = Instant::now();
    let rgb = src_img.to_rgb8();
    let out_w = w * 2;
    let out_h = h * 2;

    let tile_size: u32 = 128;
    let overlap: u32 = 16;
    let step = tile_size - overlap * 2;

    let mut acc_r = vec![0.0f32; (out_w * out_h) as usize];
    let mut acc_g = vec![0.0f32; (out_w * out_h) as usize];
    let mut acc_b = vec![0.0f32; (out_w * out_h) as usize];
    let mut acc_w = vec![0.0f32; (out_w * out_h) as usize];

    let (_, provider) = with_session(model_id, prefer_gpu, |session| {
        let mut y0 = 0u32;
        loop {
            let mut x0 = 0u32;
            let ty_end = (y0 + tile_size).min(h);
            let ty_start = ty_end.saturating_sub(tile_size);
            let th = ty_end - ty_start;

            loop {
                let tx_end = (x0 + tile_size).min(w);
                let tx_start = tx_end.saturating_sub(tile_size);
                let tw = tx_end - tx_start;

                // Swin2SR exige múltiplo de 8 (pad_size = 8)
                let pad_w = ((tw + 7) / 8) * 8;
                let pad_h = ((th + 7) / 8) * 8;
                let plane = (pad_w * pad_h) as usize;
                let mut input = vec![0.0f32; 3 * plane];

                for py in 0..pad_h {
                    let sy = ty_start + py.min(th - 1);
                    for px in 0..pad_w {
                        let sx = tx_start + px.min(tw - 1);
                        let p = rgb.get_pixel(sx, sy);
                        let idx = (py * pad_w + px) as usize;
                        input[idx] = p[0] as f32 / 255.0;
                        input[plane + idx] = p[1] as f32 / 255.0;
                        input[2 * plane + idx] = p[2] as f32 / 255.0;
                    }
                }

                let (out_dims, out_vals) = run_single_tensor_4d(
                    session,
                    [1, 3, pad_h as usize, pad_w as usize],
                    input,
                )?;

                let oh = *out_dims.get(out_dims.len().saturating_sub(2)).unwrap_or(&((pad_h * 2) as usize)) as u32;
                let ow = *out_dims.get(out_dims.len().saturating_sub(1)).unwrap_or(&((pad_w * 2) as usize)) as u32;
                let oplane = (ow * oh) as usize;

                let valid_ow = (tw * 2).min(ow);
                let valid_oh = (th * 2).min(oh);

                for oy in 0..valid_oh {
                    let gy = ty_start * 2 + oy;
                    if gy >= out_h { continue; }
                    // Peso triangular nas bordas para eliminar qualquer linha de emenda entre tiles
                    let wy = (oy + 1).min(valid_oh - oy).min(overlap * 2).max(1) as f32;
                    for ox in 0..valid_ow {
                        let gx = tx_start * 2 + ox;
                        if gx >= out_w { continue; }
                        let wx = (ox + 1).min(valid_ow - ox).min(overlap * 2).max(1) as f32;
                        let weight = wx * wy;
                        let oidx = (oy * ow + ox) as usize;
                        let gidx = (gy * out_w + gx) as usize;

                        acc_r[gidx] += out_vals[oidx].clamp(0.0, 1.0) * weight;
                        acc_g[gidx] += out_vals[oplane + oidx].clamp(0.0, 1.0) * weight;
                        acc_b[gidx] += out_vals[2 * oplane + oidx].clamp(0.0, 1.0) * weight;
                        acc_w[gidx] += weight;
                    }
                }

                if tx_end >= w {
                    break;
                }
                x0 = x0.saturating_add(step);
            }

            if ty_end >= h {
                break;
            }
            y0 = y0.saturating_add(step);
        }
        Ok(())
    })?;

    // Preserva transparência se a imagem original tiver canal alpha
    let orig_has_alpha = src_img.color().has_alpha();
    let upscaled_alpha = if orig_has_alpha {
        let orig_rgba = src_img.to_rgba8();
        let mut a_img = GrayImage::new(w, h);
        for (x, y, p) in orig_rgba.enumerate_pixels() {
            a_img.put_pixel(x, y, Luma([p[3]]));
        }
        Some(imageops::resize(&a_img, out_w, out_h, FilterType::Lanczos3))
    } else {
        None
    };

    let mut out_rgba = RgbaImage::new(out_w, out_h);
    for y in 0..out_h {
        for x in 0..out_w {
            let idx = (y * out_w + x) as usize;
            let inv = if acc_w[idx] > 0.0 { 1.0 / acc_w[idx] } else { 1.0 };
            let r = (acc_r[idx] * inv * 255.0).round().clamp(0.0, 255.0) as u8;
            let g = (acc_g[idx] * inv * 255.0).round().clamp(0.0, 255.0) as u8;
            let b = (acc_b[idx] * inv * 255.0).round().clamp(0.0, 255.0) as u8;
            let a = upscaled_alpha
                .as_ref()
                .map(|am| am.get_pixel(x, y)[0])
                .unwrap_or(255);
            out_rgba.put_pixel(x, y, Rgba([r, g, b, a]));
        }
    }

    let elapsed = started.elapsed().as_millis() as u64;
    Ok((DynamicImage::ImageRgba8(out_rgba), provider, elapsed))
}

pub fn preview_upscale_2x(
    raw_path: &str,
    opts: &UpscaleOptions,
) -> Result<AiPreviewResult, String> {
    let canonical = validate_input_file(raw_path)?;
    let (src_img, _) = decode_image_safe(&canonical)?;
    let (orig_w, orig_h) = (src_img.width(), src_img.height());

    let (upscaled, provider, ms) =
        upscale_image_2x_dynamic(&src_img, &opts.model_id, opts.prefer_gpu)?;
    let (out_w, out_h) = (upscaled.width(), upscaled.height());

    let before_data_url = make_preview_data_url(&src_img, 760)?;
    let after_data_url = make_preview_data_url(&upscaled, 760)?;

    Ok(AiPreviewResult {
        before_data_url,
        after_data_url,
        mask_data_url: None,
        provider_used: provider,
        inference_ms: ms,
        original_width: orig_w,
        original_height: orig_h,
        output_width: out_w,
        output_height: out_h,
    })
}

pub fn run_upscale_batch(
    req: UpscaleBatchRequest,
    app: &AppHandle,
) -> Result<BatchReport, String> {
    if req.input_paths.is_empty() {
        return Err("Nenhuma imagem na fila para upscale.".to_string());
    }
    let output_dir = validate_output_dir(&req.output_dir)?;
    let total = req.input_paths.len();
    let mut items = Vec::with_capacity(total);

    for (idx, raw_path) in req.input_paths.iter().enumerate() {
        let res = upscale_one(raw_path, &output_dir, &req.options);
        let file_label = Path::new(raw_path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("imagem")
            .to_string();

        let _ = app.emit(
            "cobalt://batch-progress",
            BatchProgressEvent {
                mode: "ai-upscale".to_string(),
                completed: idx + 1,
                total,
                current_file: file_label,
            },
        );
        items.push(res);
    }

    let succeeded = items.iter().filter(|i| i.success).count();
    let failed = items.len() - succeeded;
    let total_input_bytes: u64 = items.iter().map(|i| i.input_bytes).sum();
    let total_output_bytes: u64 = items.iter().map(|i| i.output_bytes).sum();

    Ok(BatchReport {
        total,
        succeeded,
        failed,
        total_input_bytes,
        total_output_bytes,
        output_dir: output_dir.to_string_lossy().to_string(),
        items,
    })
}

fn upscale_one(raw_path: &str, output_dir: &Path, opts: &UpscaleOptions) -> FileProcessResult {
    let canonical = match validate_input_file(raw_path) {
        Ok(p) => p,
        Err(e) => {
            return FileProcessResult {
                input_path: raw_path.to_string(),
                output_path: None,
                input_bytes: 0,
                output_bytes: 0,
                width: 0,
                height: 0,
                sha256: None,
                success: false,
                error: Some(e),
            }
        }
    };

    let input_bytes = fs::metadata(&canonical).map(|m| m.len()).unwrap_or(0);
    let (src_img, _) = match decode_image_safe(&canonical) {
        Ok(v) => v,
        Err(e) => {
            return FileProcessResult {
                input_path: canonical.to_string_lossy().to_string(),
                output_path: None,
                input_bytes,
                output_bytes: 0,
                width: 0,
                height: 0,
                sha256: None,
                success: false,
                error: Some(e),
            }
        }
    };

    let (upscaled, _, _) =
        match upscale_image_2x_dynamic(&src_img, &opts.model_id, opts.prefer_gpu) {
            Ok(v) => v,
            Err(e) => {
                return FileProcessResult {
                    input_path: canonical.to_string_lossy().to_string(),
                    output_path: None,
                    input_bytes,
                    output_bytes: 0,
                    width: 0,
                    height: 0,
                    sha256: None,
                    success: false,
                    error: Some(e),
                }
            }
        };

    let (encoded, ext, w, h) =
        match encode_image_bytes(&upscaled, &opts.output_format, opts.quality, "default", "#FFFFFF")
        {
            Ok(v) => v,
            Err(e) => {
                return FileProcessResult {
                    input_path: canonical.to_string_lossy().to_string(),
                    output_path: None,
                    input_bytes,
                    output_bytes: 0,
                    width: 0,
                    height: 0,
                    sha256: None,
                    success: false,
                    error: Some(e),
                }
            }
        };

    let orig = canonical.file_stem().and_then(|s| s.to_str()).unwrap_or("imagem");
    let stem = format!("{}_2x", orig);
    let out_path = match resolve_safe_output_path(
        output_dir,
        &stem,
        ext,
        opts.overwrite_existing,
        &canonical,
    ) {
        Ok(p) => p,
        Err(e) => {
            return FileProcessResult {
                input_path: canonical.to_string_lossy().to_string(),
                output_path: None,
                input_bytes,
                output_bytes: 0,
                width: w,
                height: h,
                sha256: None,
                success: false,
                error: Some(e),
            }
        }
    };

    let hash = sha256_hex(&encoded);
    let out_bytes = encoded.len() as u64;

    if let Err(e) = atomic_write_bytes(&out_path, &encoded) {
        return FileProcessResult {
            input_path: canonical.to_string_lossy().to_string(),
            output_path: None,
            input_bytes,
            output_bytes: 0,
            width: w,
            height: h,
            sha256: None,
            success: false,
            error: Some(e),
        };
    }

    FileProcessResult {
        input_path: canonical.to_string_lossy().to_string(),
        output_path: Some(out_path.to_string_lossy().to_string()),
        input_bytes,
        output_bytes: out_bytes,
        width: w,
        height: h,
        sha256: Some(hash),
        success: true,
        error: None,
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InpaintOptions {
    pub prefer_gpu: bool,
    pub output_format: String,
    pub quality: u8,
    pub overwrite_existing: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveInpaintRequest {
    pub path: String,
    pub mask_png_base64: String,
    pub output_dir: String,
    pub options: InpaintOptions,
}

fn decode_mask_base64(mask_b64: &str, target_w: u32, target_h: u32) -> Result<GrayImage, String> {
    let cleaned = mask_b64
        .split_once(',')
        .map(|(_, data)| data)
        .unwrap_or(mask_b64)
        .trim();

    let raw = BASE64
        .decode(cleaned)
        .map_err(|e| format!("Máscara base64 inválida: {}", e))?;

    let mask_dyn = image::load_from_memory(&raw)
        .map_err(|e| format!("Falha ao decodificar máscara PNG: {}", e))?;

    // No canvas HTML, o traço do pincel é desenhado com alpha > 0 sobre fundo transparente (ou branco sobre preto)
    let rgba = mask_dyn.to_rgba8();
    let (mw, mh) = rgba.dimensions();
    let mut gray = GrayImage::new(mw, mh);
    for (x, y, p) in rgba.enumerate_pixels() {
        let is_painted = p[3] > 30 && (p[0] > 20 || p[1] > 20 || p[2] > 20);
        gray.put_pixel(x, y, Luma([if is_painted { 255 } else { 0 }]));
    }

    if mw != target_w || mh != target_h {
        Ok(imageops::resize(&gray, target_w, target_h, FilterType::Nearest))
    } else {
        Ok(gray)
    }
}

/// Borracha Mágica (LaMa ONNX) com recorte inteligente de contexto + blend suave nas bordas,
/// preservando 100% da resolução original da foto fora da área apagada.
pub fn inpaint_lama_dynamic(
    src_img: &DynamicImage,
    mask_img: &GrayImage,
    prefer_gpu: bool,
) -> Result<(DynamicImage, String, u64), String> {
    let started = Instant::now();
    let mut orig_rgba = src_img.to_rgba8();
    let (orig_w, orig_h) = orig_rgba.dimensions();

    // Localiza bounding box da máscara pintada
    let mut min_x = orig_w;
    let mut min_y = orig_h;
    let mut max_x = 0u32;
    let mut max_y = 0u32;
    let mut painted_count = 0usize;

    for (x, y, p) in mask_img.enumerate_pixels() {
        if p[0] > 127 {
            painted_count += 1;
            if x < min_x { min_x = x; }
            if y < min_y { min_y = y; }
            if x > max_x { max_x = x; }
            if y > max_y { max_y = y; }
        }
    }

    if painted_count == 0 {
        return Err("Pinte sobre o objeto ou marca que deseja apagar antes de executar.".to_string());
    }

    // Expande região de contexto para dar referência de textura ao LaMa mantendo nitidez máxima
    let bw = (max_x - min_x + 1).max(1);
    let bh = (max_y - min_y + 1).max(1);
    let pad = ((bw.max(bh) as f32) * 0.85).round().max(128.0) as u32;
    let side = (bw.max(bh) + pad * 2).max(512).min(orig_w.max(orig_h));

    let cx = min_x + bw / 2;
    let cy = min_y + bh / 2;
    let half_s = side / 2;

    let crop_x0 = cx.saturating_sub(half_s).min(orig_w.saturating_sub(1));
    let crop_y0 = cy.saturating_sub(half_s).min(orig_h.saturating_sub(1));
    let crop_x1 = (crop_x0 + side).min(orig_w);
    let crop_y1 = (crop_y0 + side).min(orig_h);
    let crop_w = (crop_x1 - crop_x0).max(1);
    let crop_h = (crop_y1 - crop_y0).max(1);

    let cropped_rgb = imageops::crop_imm(&src_img.to_rgb8(), crop_x0, crop_y0, crop_w, crop_h).to_image();
    let cropped_mask = imageops::crop_imm(mask_img, crop_x0, crop_y0, crop_w, crop_h).to_image();

    const LAMA_SIZE: u32 = 512;
    let rgb_512 = imageops::resize(&cropped_rgb, LAMA_SIZE, LAMA_SIZE, FilterType::Triangle);
    let mask_512 = imageops::resize(&cropped_mask, LAMA_SIZE, LAMA_SIZE, FilterType::Nearest);

    let plane = (LAMA_SIZE * LAMA_SIZE) as usize;
    let mut img_vec = vec![0.0f32; 3 * plane];
    let mut mask_vec = vec![0.0f32; plane];

    for y in 0..LAMA_SIZE {
        for x in 0..LAMA_SIZE {
            let p = rgb_512.get_pixel(x, y);
            let m = mask_512.get_pixel(x, y)[0];
            let idx = (y * LAMA_SIZE + x) as usize;
            img_vec[idx] = p[0] as f32 / 255.0;
            img_vec[plane + idx] = p[1] as f32 / 255.0;
            img_vec[2 * plane + idx] = p[2] as f32 / 255.0;
            mask_vec[idx] = if m > 127 { 1.0 } else { 0.0 };
        }
    }

    let (out_vals, provider) = with_session("lama-inpaint", prefer_gpu, |session| {
        let img_tensor = Tensor::from_array(([1usize, 3, LAMA_SIZE as usize, LAMA_SIZE as usize], img_vec))
            .map_err(|e| format!("Erro ao criar tensor image LaMa: {}", e))?;
        let mask_tensor = Tensor::from_array(([1usize, 1, LAMA_SIZE as usize, LAMA_SIZE as usize], mask_vec))
            .map_err(|e| format!("Erro ao criar tensor mask LaMa: {}", e))?;

        let outputs = session
            .run(ort::inputs!["image" => img_tensor, "mask" => mask_tensor])
            .map_err(|e| format!("Falha na inferência LaMa ONNX: {}", e))?;

        let (_, slice) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("Falha ao extrair saída LaMa: {}", e))?;
        Ok(slice.to_vec())
    })?;

    if out_vals.len() < 3 * plane {
        return Err("Saída do modelo LaMa menor que o esperado.".to_string());
    }

    // Auto-detecta se LaMa retornou [0, 255] ou [0, 1]
    let mut max_v = 0.0f32;
    for &v in out_vals.iter().step_by(31) {
        if v > max_v { max_v = v; }
    }
    let scale = if max_v <= 2.0 { 255.0 } else { 1.0 };

    let mut patch_512 = image::RgbImage::new(LAMA_SIZE, LAMA_SIZE);
    for y in 0..LAMA_SIZE {
        for x in 0..LAMA_SIZE {
            let idx = (y * LAMA_SIZE + x) as usize;
            let r = (out_vals[idx] * scale).round().clamp(0.0, 255.0) as u8;
            let g = (out_vals[plane + idx] * scale).round().clamp(0.0, 255.0) as u8;
            let b = (out_vals[2 * plane + idx] * scale).round().clamp(0.0, 255.0) as u8;
            patch_512.put_pixel(x, y, image::Rgb([r, g, b]));
        }
    }

    let patch_full = imageops::resize(&patch_512, crop_w, crop_h, FilterType::Lanczos3);

    // Suaviza borda da máscara para transição imperceptível com os pixels originais intocados
    let feathered_mask = imageops::blur(&cropped_mask, 2.5);

    for y in 0..crop_h {
        for x in 0..crop_w {
            let m_hard = cropped_mask.get_pixel(x, y)[0];
            let m_soft = feathered_mask.get_pixel(x, y)[0];
            let blend_u8 = m_hard.max(m_soft);
            if blend_u8 == 0 {
                continue;
            }
            let t = blend_u8 as f32 / 255.0;
            let gx = crop_x0 + x;
            let gy = crop_y0 + y;
            let orig_p = orig_rgba.get_pixel(gx, gy);
            let new_p = patch_full.get_pixel(x, y);

            let r = (orig_p[0] as f32 * (1.0 - t) + new_p[0] as f32 * t).round() as u8;
            let g = (orig_p[1] as f32 * (1.0 - t) + new_p[1] as f32 * t).round() as u8;
            let b = (orig_p[2] as f32 * (1.0 - t) + new_p[2] as f32 * t).round() as u8;
            orig_rgba.put_pixel(gx, gy, Rgba([r, g, b, orig_p[3]]));
        }
    }

    let elapsed = started.elapsed().as_millis() as u64;
    Ok((DynamicImage::ImageRgba8(orig_rgba), provider, elapsed))
}

pub fn preview_inpaint_lama(
    raw_path: &str,
    mask_png_base64: &str,
    prefer_gpu: bool,
) -> Result<AiPreviewResult, String> {
    let canonical = validate_input_file(raw_path)?;
    let (src_img, _) = decode_image_safe(&canonical)?;
    let (orig_w, orig_h) = (src_img.width(), src_img.height());
    let mask = decode_mask_base64(mask_png_base64, orig_w, orig_h)?;

    let (result_img, provider, ms) = inpaint_lama_dynamic(&src_img, &mask, prefer_gpu)?;
    let before_data_url = make_preview_data_url(&src_img, 820)?;
    let after_data_url = make_preview_data_url(&result_img, 820)?;

    Ok(AiPreviewResult {
        before_data_url,
        after_data_url,
        mask_data_url: None,
        provider_used: provider,
        inference_ms: ms,
        original_width: orig_w,
        original_height: orig_h,
        output_width: result_img.width(),
        output_height: result_img.height(),
    })
}

pub fn save_inpaint_lama(req: SaveInpaintRequest) -> Result<FileProcessResult, String> {
    let canonical = validate_input_file(&req.path)?;
    let output_dir = validate_output_dir(&req.output_dir)?;
    let input_bytes = fs::metadata(&canonical).map(|m| m.len()).unwrap_or(0);
    let (src_img, _) = decode_image_safe(&canonical)?;
    let mask = decode_mask_base64(&req.mask_png_base64, src_img.width(), src_img.height())?;

    let (result_img, _, _) = inpaint_lama_dynamic(&src_img, &mask, req.options.prefer_gpu)?;
    let (encoded, ext, w, h) = encode_image_bytes(
        &result_img,
        &req.options.output_format,
        req.options.quality,
        "default",
        "#FFFFFF",
    )?;

    let orig = canonical.file_stem().and_then(|s| s.to_str()).unwrap_or("imagem");
    let stem = format!("{}_limpo", orig);
    let out_path = resolve_safe_output_path(
        &output_dir,
        &stem,
        ext,
        req.options.overwrite_existing,
        &canonical,
    )?;

    let hash = sha256_hex(&encoded);
    let out_bytes = encoded.len() as u64;
    atomic_write_bytes(&out_path, &encoded)?;

    Ok(FileProcessResult {
        input_path: canonical.to_string_lossy().to_string(),
        output_path: Some(out_path.to_string_lossy().to_string()),
        input_bytes,
        output_bytes: out_bytes,
        width: w,
        height: h,
        sha256: Some(hash),
        success: true,
        error: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::manager::MODEL_CATALOG;

    #[test]
    fn catalog_integrity_and_security_rules() {
        assert!(MODEL_CATALOG.len() >= 4);
        for spec in MODEL_CATALOG {
            assert!(
                spec.download_url.starts_with("https://huggingface.co/"),
                "URL não confiável: {}",
                spec.download_url
            );
            assert_eq!(spec.sha256.len(), 64, "SHA-256 inválido em {}", spec.id);
            assert!(
                spec.license.contains("MIT") || spec.license.contains("Apache"),
                "Licença comercial não verificada em {}",
                spec.id
            );
        }
        let status = get_ai_runtime_status();
        assert!(status.active_model_id.is_none());
    }

    #[test]
    #[ignore = "Requer modelos baixados localmente em AppData para teste real de inferência GPU"]
    fn real_gpu_inference_birefnet_and_swin2sr() {
        let logo_path = Path::new("..\\assets\\cobalt-logo.jpg");
        let (img, _) = decode_image_safe(logo_path).expect("deve decodificar cobalt-logo.jpg");

        // 1) Teste real BiRefNet Lite (FP16) na GPU DirectML
        let (cutout, bg_provider, bg_ms) =
            remove_background_dynamic(&img, "birefnet-lite", true, true, 0.5)
                .expect("BiRefNet Lite deve rodar sem erros");
        println!(
            "[GPU TEST] BiRefNet Lite -> provider='{}', time={}ms, size={}x{}",
            bg_provider,
            bg_ms,
            cutout.width(),
            cutout.height()
        );
        assert_eq!((cutout.width(), cutout.height()), (img.width(), img.height()));

        let rgba = cutout.to_rgba8();
        let transparent_px = rgba.pixels().filter(|p| p[3] < 20).count();
        let opaque_px = rgba.pixels().filter(|p| p[3] > 235).count();
        println!(
            "[GPU TEST] BiRefNet alpha stats -> transparent={}, opaque={}",
            transparent_px, opaque_px
        );
        assert!(transparent_px > 10_000, "Deveria recortar pixels de fundo");
        assert!(opaque_px > 10_000, "Deveria preservar pixels do objeto");

        // 2ª chamada (sessão já aquecida na VRAM!)
        let (_, _, bg_ms_warm) =
            remove_background_dynamic(&img, "birefnet-lite", true, true, 0.5)
                .expect("2a chamada aquecida deve funcionar");
        println!("[GPU TEST] BiRefNet Lite (warm VRAM) -> {}ms", bg_ms_warm);

        // Libera VRAM explicitamente
        unload_active_model().expect("unload VRAM");
        assert!(get_ai_runtime_status().active_model_id.is_none());

        // 2) Teste real Swin2SR 2× Upscaler (tiled) na GPU DirectML
        let small_path = Path::new("..\\src\\assets\\cobalt-logo.png");
        let (small_img, _) = decode_image_safe(small_path).expect("deve decodificar logo 160x160");
        let (upscaled, up_provider, up_ms) =
            upscale_image_2x_dynamic(&small_img, "swin2sr-x2", true)
                .expect("Swin2SR 2x deve rodar sem erros");
        println!(
            "[GPU TEST] Swin2SR 2x -> provider='{}', time={}ms, {}x{} -> {}x{}",
            up_provider,
            up_ms,
            small_img.width(),
            small_img.height(),
            upscaled.width(),
            upscaled.height()
        );
        assert_eq!(upscaled.width(), small_img.width() * 2);
        assert_eq!(upscaled.height(), small_img.height() * 2);

        unload_active_model().expect("unload VRAM final");
    }

    #[test]
    #[ignore = "Requer lama_fp32.onnx baixado em AppData para teste real na GPU"]
    fn real_gpu_inference_lama_inpainting() {
        let logo_path = Path::new("..\\assets\\cobalt-logo.jpg");
        let (img, _) = decode_image_safe(logo_path).expect("deve decodificar cobalt-logo.jpg");

        // Pinta um quadrado 120x120 no centro simulando o pincel da Borracha Mágica
        let mut mask = GrayImage::from_pixel(img.width(), img.height(), Luma([0]));
        for y in 440..560 {
            for x in 440..560 {
                mask.put_pixel(x, y, Luma([255]));
            }
        }

        let (cleaned, provider, ms) =
            inpaint_lama_dynamic(&img, &mask, true).expect("LaMa deve rodar sem erros na GPU");
        println!(
            "[GPU TEST] LaMa Inpainting -> provider='{}', time={}ms, size={}x{}",
            provider,
            ms,
            cleaned.width(),
            cleaned.height()
        );
        assert_eq!((cleaned.width(), cleaned.height()), (img.width(), img.height()));

        // Verifica que os pixels fora da área mascarada permaneceram 100% intactos
        let orig_corner = img.to_rgba8().get_pixel(5, 5).0;
        let new_corner = cleaned.to_rgba8().get_pixel(5, 5).0;
        assert_eq!(orig_corner, new_corner);

        unload_active_model().expect("unload VRAM LaMa");
    }

    #[test]
    fn export_refined_cutout_applies_edited_mask_full_res() {
        let tmp = std::env::temp_dir().join("cobalt_refined_cutout_test");
        let _ = fs::create_dir_all(&tmp);
        let src_path = tmp.join("source_400x300.png");

        // Imagem original 400x300 azul cobalto opaca
        let src = RgbaImage::from_pixel(400, 300, Rgba([37, 99, 235, 255]));
        src.save(&src_path).expect("salvar imagem de teste");

        // Máscara editada em 200x150 (simulando canvas): metade esquerda 255 (manter), metade direita 0 (apagar)
        let mut mask = RgbaImage::from_pixel(200, 150, Rgba([0, 0, 0, 255]));
        for y in 0..150 {
            for x in 0..100 {
                mask.put_pixel(x, y, Rgba([255, 255, 255, 255]));
            }
        }
        let mask_url = make_preview_data_url(&DynamicImage::ImageRgba8(mask), 400)
            .expect("codificar mascara base64");

        let req = ExportRefinedCutoutRequest {
            path: src_path.to_string_lossy().to_string(),
            edited_mask_png_base64: mask_url,
            output_dir: tmp.to_string_lossy().to_string(),
            options: RemoveBgOptions {
                model_id: "birefnet-lite".to_string(),
                prefer_gpu: true,
                defringe: true,
                edge_softness: 0.4,
                output_format: "png".to_string(),
                quality: 92,
                solid_bg_hex: None,
                apply_product_preset: None,
                overwrite_existing: true,
            },
        };

        let res = export_refined_cutout(req).expect("export_refined_cutout deve funcionar");
        assert!(res.success);
        assert_eq!((res.width, res.height), (400, 300));
        let out_file = res.output_path.expect("deve retornar caminho de saída");
        let (decoded, _) = decode_image_safe(Path::new(&out_file)).expect("decodificar saída");
        let rgba = decoded.to_rgba8();

        // Metade esquerda preservada (opaca) e metade direita apagada (transparente)
        assert_eq!(rgba.get_pixel(50, 150)[3], 255);
        assert_eq!(rgba.get_pixel(350, 150)[3], 0);

        let _ = fs::remove_dir_all(&tmp);
    }
}
