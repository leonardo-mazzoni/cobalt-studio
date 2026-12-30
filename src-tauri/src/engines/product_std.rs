use crate::engines::image_engine::{
    decode_image_safe, encode_image_bytes, make_preview_data_url, parse_hex_rgb,
    BatchProgressEvent, BatchReport, FileProcessResult,
};
use crate::logger;
use crate::security::{
    atomic_write_bytes, resolve_safe_output_path, sha256_hex, validate_input_file,
    validate_output_dir,
};
use image::imageops::{self, FilterType};
use image::{DynamicImage, Rgba, RgbaImage};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductPresetConfig {
    pub canvas_width: u32,
    pub canvas_height: u32,
    pub padding_percent: f32,      // 0.0 a 40.0 (%)
    pub auto_crop: bool,           // Recorta bordas vazias pelo canal alpha
    pub trim_solid_bg: bool,       // Recorta bordas sólidas uniformes (ex: foto em fundo branco)
    pub trim_tolerance: u8,        // 0 a 60
    pub background_mode: String,   // "transparent" | "solid" | "gradient"
    pub background_color: String,  // "#FFFFFF"
    pub background_color_end: String, // "#E2E8F0"
    pub add_shadow: bool,
    pub shadow_opacity: f32,       // 0.0 a 0.75
    pub shadow_blur: f32,          // 2.0 a 32.0
    pub shadow_offset_y: i32,      // -30 a 50
    pub output_format: String,     // "png" | "jpg" | "webp" | "ico"
    pub quality: u8,               // 1 a 100
    pub filename_prefix: String,   // Ex: "produto" -> produto-001.webp (vazio = original_padrao)
    pub overwrite_existing: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StandardizeBatchRequest {
    pub input_paths: Vec<String>,
    pub output_dir: String,
    pub config: ProductPresetConfig,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductPreviewResult {
    pub preview_data_url: String,
    pub original_width: u32,
    pub original_height: u32,
    pub cropped_width: u32,
    pub cropped_height: u32,
    pub final_width: u32,
    pub final_height: u32,
}

fn color_distance(a: [u8; 3], b: [u8; 3]) -> u8 {
    let dr = a[0].abs_diff(b[0]);
    let dg = a[1].abs_diff(b[1]);
    let db = a[2].abs_diff(b[2]);
    dr.max(dg).max(db)
}

fn detect_subject_bounds(
    rgba: &RgbaImage,
    auto_crop: bool,
    trim_solid_bg: bool,
    tolerance: u8,
) -> (u32, u32, u32, u32) {
    let (w, h) = rgba.dimensions();
    if (!auto_crop && !trim_solid_bg) || w < 2 || h < 2 {
        return (0, 0, w, h);
    }

    // Verifica se há pixels transparentes reais na imagem
    let mut has_transparency = false;
    'alpha_scan: for y in (0..h).step_by(2.max((h / 64) as usize)) {
        for x in (0..w).step_by(2.max((w / 64) as usize)) {
            if rgba.get_pixel(x, y)[3] < 245 {
                has_transparency = true;
                break 'alpha_scan;
            }
        }
    }

    let mut min_x = w;
    let mut min_y = h;
    let mut max_x = 0u32;
    let mut max_y = 0u32;

    if has_transparency && auto_crop {
        for (x, y, p) in rgba.enumerate_pixels() {
            if p[3] > 12 {
                if x < min_x { min_x = x; }
                if y < min_y { min_y = y; }
                if x > max_x { max_x = x; }
                if y > max_y { max_y = y; }
            }
        }
    } else if trim_solid_bg {
        // Amostra os 4 cantos para identificar a cor de fundo uniforme
        let corners = [
            rgba.get_pixel(0, 0),
            rgba.get_pixel(w - 1, 0),
            rgba.get_pixel(0, h - 1),
            rgba.get_pixel(w - 1, h - 1),
        ];
        let bg = [
            ((corners[0][0] as u16 + corners[1][0] as u16 + corners[2][0] as u16 + corners[3][0] as u16) / 4) as u8,
            ((corners[0][1] as u16 + corners[1][1] as u16 + corners[2][1] as u16 + corners[3][1] as u16) / 4) as u8,
            ((corners[0][2] as u16 + corners[1][2] as u16 + corners[2][2] as u16 + corners[3][2] as u16) / 4) as u8,
        ];
        let tol = tolerance.clamp(2, 60);

        for (x, y, p) in rgba.enumerate_pixels() {
            if p[3] > 12 && color_distance([p[0], p[1], p[2]], bg) > tol {
                if x < min_x { min_x = x; }
                if y < min_y { min_y = y; }
                if x > max_x { max_x = x; }
                if y > max_y { max_y = y; }
            }
        }
    } else {
        return (0, 0, w, h);
    }

    if min_x > max_x || min_y > max_y {
        return (0, 0, w, h);
    }

    (min_x, min_y, max_x - min_x + 1, max_y - min_y + 1)
}

fn alpha_blend_over(dst: &mut Rgba<u8>, src: Rgba<u8>) {
    let sa = src[3] as f32 / 255.0;
    if sa <= 0.001 {
        return;
    }
    let da = dst[3] as f32 / 255.0;
    let out_a = sa + da * (1.0 - sa);
    if out_a <= 0.001 {
        *dst = Rgba([0, 0, 0, 0]);
        return;
    }

    let r = (src[0] as f32 * sa + dst[0] as f32 * da * (1.0 - sa)) / out_a;
    let g = (src[1] as f32 * sa + dst[1] as f32 * da * (1.0 - sa)) / out_a;
    let b = (src[2] as f32 * sa + dst[2] as f32 * da * (1.0 - sa)) / out_a;

    *dst = Rgba([
        r.round().clamp(0.0, 255.0) as u8,
        g.round().clamp(0.0, 255.0) as u8,
        b.round().clamp(0.0, 255.0) as u8,
        (out_a * 255.0).round().clamp(0.0, 255.0) as u8,
    ]);
}

fn build_background_canvas(width: u32, height: u32, cfg: &ProductPresetConfig) -> RgbaImage {
    match cfg.background_mode.as_str() {
        "solid" => {
            let [r, g, b] = parse_hex_rgb(&cfg.background_color);
            RgbaImage::from_pixel(width, height, Rgba([r, g, b, 255]))
        }
        "gradient" => {
            let c1 = parse_hex_rgb(&cfg.background_color);
            let c2 = parse_hex_rgb(&cfg.background_color_end);
            let mut canvas = RgbaImage::new(width, height);
            let denom = (height.saturating_sub(1)).max(1) as f32;
            for y in 0..height {
                let t = y as f32 / denom;
                let r = (c1[0] as f32 * (1.0 - t) + c2[0] as f32 * t).round() as u8;
                let g = (c1[1] as f32 * (1.0 - t) + c2[1] as f32 * t).round() as u8;
                let b = (c1[2] as f32 * (1.0 - t) + c2[2] as f32 * t).round() as u8;
                for x in 0..width {
                    canvas.put_pixel(x, y, Rgba([r, g, b, 255]));
                }
            }
            canvas
        }
        _ => RgbaImage::from_pixel(width, height, Rgba([0, 0, 0, 0])),
    }
}

pub fn render_standardized_image(
    src_img: &DynamicImage,
    cfg: &ProductPresetConfig,
    scale_override: Option<f32>,
) -> (DynamicImage, (u32, u32)) {
    let scale = scale_override.unwrap_or(1.0).clamp(0.1, 1.0);
    let canvas_w = ((cfg.canvas_width.clamp(64, 8000) as f32) * scale).round().max(32.0) as u32;
    let canvas_h = ((cfg.canvas_height.clamp(64, 8000) as f32) * scale).round().max(32.0) as u32;

    let rgba = src_img.to_rgba8();
    let (bx, by, bw, bh) = detect_subject_bounds(
        &rgba,
        cfg.auto_crop,
        cfg.trim_solid_bg,
        cfg.trim_tolerance,
    );

    let cropped = imageops::crop_imm(&rgba, bx, by, bw, bh).to_image();

    // Área útil interna respeitando a margem percentual padronizada
    let pad_ratio = (cfg.padding_percent.clamp(0.0, 42.0)) / 100.0;
    let inner_w = ((canvas_w as f32) * (1.0 - 2.0 * pad_ratio)).round().max(16.0) as u32;
    let inner_h = ((canvas_h as f32) * (1.0 - 2.0 * pad_ratio)).round().max(16.0) as u32;

    let ratio_w = inner_w as f32 / bw.max(1) as f32;
    let ratio_h = inner_h as f32 / bh.max(1) as f32;
    let fit_scale = ratio_w.min(ratio_h);

    let target_w = ((bw as f32 * fit_scale).round() as u32).clamp(1, inner_w);
    let target_h = ((bh as f32 * fit_scale).round() as u32).clamp(1, inner_h);

    let resized = imageops::resize(&cropped, target_w, target_h, FilterType::Lanczos3);

    let mut canvas = build_background_canvas(canvas_w, canvas_h, cfg);

    let offset_x = ((canvas_w as i32) - (target_w as i32)) / 2;
    let offset_y = ((canvas_h as i32) - (target_h as i32)) / 2;

    // Sombra de estúdio opcional baseada na silhueta do produto
    if cfg.add_shadow && cfg.shadow_opacity > 0.01 {
        let shadow_alpha_mult = cfg.shadow_opacity.clamp(0.0, 0.85);
        let blur_sigma = (cfg.shadow_blur.clamp(1.0, 36.0) * scale).max(1.0);
        let shadow_dy = (cfg.shadow_offset_y as f32 * scale).round() as i32;

        let mut shadow_layer = RgbaImage::from_pixel(canvas_w, canvas_h, Rgba([0, 0, 0, 0]));
        for (x, y, p) in resized.enumerate_pixels() {
            let sx = offset_x + x as i32;
            let sy = offset_y + y as i32 + shadow_dy;
            if sx >= 0 && sy >= 0 && (sx as u32) < canvas_w && (sy as u32) < canvas_h {
                let a = (p[3] as f32 * shadow_alpha_mult).round() as u8;
                shadow_layer.put_pixel(sx as u32, sy as u32, Rgba([6, 10, 20, a]));
            }
        }

        let blurred_shadow = imageops::blur(&shadow_layer, blur_sigma);
        for (x, y, sp) in blurred_shadow.enumerate_pixels() {
            if sp[3] > 0 {
                let dst = canvas.get_pixel_mut(x, y);
                alpha_blend_over(dst, *sp);
            }
        }
    }

    // Compõe o produto centralizado sobre o canvas
    for (x, y, p) in resized.enumerate_pixels() {
        let dx = offset_x + x as i32;
        let dy = offset_y + y as i32;
        if dx >= 0 && dy >= 0 && (dx as u32) < canvas_w && (dy as u32) < canvas_h {
            let dst = canvas.get_pixel_mut(dx as u32, dy as u32);
            alpha_blend_over(dst, *p);
        }
    }

    (DynamicImage::ImageRgba8(canvas), (bw, bh))
}

pub fn preview_product(raw_path: &str, cfg: &ProductPresetConfig) -> Result<ProductPreviewResult, String> {
    let canonical = validate_input_file(raw_path)?;
    let (src_img, _) = decode_image_safe(&canonical)?;
    let (orig_w, orig_h) = (src_img.width(), src_img.height());

    // Gera preview rápido com no máximo 640px mantendo proporção exata do preset
    let max_canvas = cfg.canvas_width.max(cfg.canvas_height).max(1) as f32;
    let preview_scale = (640.0 / max_canvas).min(1.0);

    let (rendered, (cw, ch)) = render_standardized_image(&src_img, cfg, Some(preview_scale));
    let preview_data_url = make_preview_data_url(&rendered, 640)?;

    Ok(ProductPreviewResult {
        preview_data_url,
        original_width: orig_w,
        original_height: orig_h,
        cropped_width: cw,
        cropped_height: ch,
        final_width: cfg.canvas_width.clamp(64, 8000),
        final_height: cfg.canvas_height.clamp(64, 8000),
    })
}

pub fn run_standardize_batch(
    req: StandardizeBatchRequest,
    app: &AppHandle,
) -> Result<BatchReport, String> {
    if req.input_paths.is_empty() {
        return Err("Nenhuma foto na fila para padronizar.".to_string());
    }

    let output_dir = validate_output_dir(&req.output_dir)?;
    let total = req.input_paths.len();
    let completed = Arc::new(AtomicUsize::new(0));

    let indexed: Vec<(usize, &String)> = req.input_paths.iter().enumerate().collect();

    let items: Vec<FileProcessResult> = indexed
        .par_iter()
        .map(|(idx, raw_path)| {
            let res = standardize_one(*idx + 1, raw_path, &output_dir, &req.config);
            if !res.success {
                if let Some(ref err) = res.error {
                    logger::log_error(
                        "product_std::batch",
                        err,
                        Some(&format!("arquivo={}", raw_path)),
                    );
                }
            }
            let done = completed.fetch_add(1, Ordering::SeqCst) + 1;
            let file_label = Path::new(raw_path)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("produto")
                .to_string();

            let _ = app.emit(
                "cobalt://batch-progress",
                BatchProgressEvent {
                    mode: "standardizer".to_string(),
                    completed: done,
                    total,
                    current_file: file_label,
                },
            );
            res
        })
        .collect();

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

fn standardize_one(
    seq_index: usize,
    raw_path: &str,
    output_dir: &Path,
    cfg: &ProductPresetConfig,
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

    let (rendered, _) = render_standardized_image(&src_img, cfg, None);

    let bg_fallback = if cfg.background_mode == "transparent" {
        "#FFFFFF"
    } else {
        cfg.background_color.as_str()
    };

    let (encoded, ext, w, h) = match encode_image_bytes(
        &rendered,
        &cfg.output_format,
        cfg.quality,
        "default",
        bg_fallback,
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

    let stem = if !cfg.filename_prefix.trim().is_empty() {
        format!("{}-{:03}", cfg.filename_prefix.trim(), seq_index)
    } else {
        let orig = canonical
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("produto");
        format!("{}_padrao", orig)
    };

    let out_path = match resolve_safe_output_path(
        output_dir,
        &stem,
        ext,
        cfg.overwrite_existing,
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engines::image_engine::encode_image_bytes;

    fn sample_cutout_image() -> DynamicImage {
        // Canvas 200x200 transparente com um quadrado azul cobalto 60x40 deslocado no canto
        let mut rgba = RgbaImage::from_pixel(200, 200, Rgba([0, 0, 0, 0]));
        for y in 20..60 {
            for x in 10..70 {
                rgba.put_pixel(x, y, Rgba([37, 99, 235, 255]));
            }
        }
        DynamicImage::ImageRgba8(rgba)
    }

    #[test]
    fn auto_crop_and_standardize_product_centering() {
        let img = sample_cutout_image();
        let cfg = ProductPresetConfig {
            canvas_width: 400,
            canvas_height: 400,
            padding_percent: 10.0,
            auto_crop: true,
            trim_solid_bg: false,
            trim_tolerance: 15,
            background_mode: "solid".to_string(),
            background_color: "#FFFFFF".to_string(),
            background_color_end: "#E2E8F0".to_string(),
            add_shadow: true,
            shadow_opacity: 0.2,
            shadow_blur: 6.0,
            shadow_offset_y: 6,
            output_format: "webp".to_string(),
            quality: 90,
            filename_prefix: "produto".to_string(),
            overwrite_existing: false,
        };

        let (rendered, (cw, ch)) = render_standardized_image(&img, &cfg, None);
        assert_eq!((cw, ch), (60, 40));
        assert_eq!((rendered.width(), rendered.height()), (400, 400));

        // Pixel central deve ser o azul cobalto do produto (agora centralizado!)
        let center = rendered.to_rgba8().get_pixel(200, 200).0;
        assert_eq!((center[0], center[1], center[2]), (37, 99, 235));

        // Canto superior esquerdo deve ser o fundo branco padronizado
        let corner = rendered.to_rgba8().get_pixel(2, 2).0;
        assert_eq!((corner[0], corner[1], corner[2]), (255, 255, 255));

        // Valida codificação multi-formato (WebP, PNG, JPG, ICO)
        for fmt in ["webp", "png", "jpg", "ico"] {
            let (bytes, ext, _, _) =
                encode_image_bytes(&rendered, fmt, 90, "default", "#FFFFFF")
                    .expect("encode should succeed");
            assert!(!bytes.is_empty());
            assert_eq!(ext, fmt);
        }
    }
}
