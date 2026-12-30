use crate::logger;
use crate::security::{
    atomic_write_bytes, image_decode_limits, resolve_safe_output_path, sha256_hex,
    validate_input_file, validate_output_dir,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType as PngFilter, PngEncoder};
use image::imageops::FilterType;
use image::{DynamicImage, ImageEncoder, ImageFormat, ImageReader, Rgba, RgbaImage};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Cursor;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageInfo {
    pub path: String,
    pub file_name: String,
    pub format: String,
    pub width: u32,
    pub height: u32,
    pub size_bytes: u64,
    pub has_alpha: bool,
    pub thumbnail_data_url: String,
    pub sha256_short: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertBatchRequest {
    pub input_paths: Vec<String>,
    pub output_dir: String,
    pub target_format: String,
    pub quality: u8,
    pub png_compression: String, // "fast" | "default" | "best"
    pub resize_enabled: bool,
    pub max_width: Option<u32>,
    pub max_height: Option<u32>,
    pub jpeg_bg_color: String, // "#FFFFFF"
    pub overwrite_existing: bool,
    pub name_suffix: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileProcessResult {
    pub input_path: String,
    pub output_path: Option<String>,
    pub input_bytes: u64,
    pub output_bytes: u64,
    pub width: u32,
    pub height: u32,
    pub sha256: Option<String>,
    pub success: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchReport {
    pub total: usize,
    pub succeeded: usize,
    pub failed: usize,
    pub total_input_bytes: u64,
    pub total_output_bytes: u64,
    pub output_dir: String,
    pub items: Vec<FileProcessResult>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchProgressEvent {
    pub mode: String,
    pub completed: usize,
    pub total: usize,
    pub current_file: String,
}

pub fn parse_hex_rgb(hex: &str) -> [u8; 3] {
    let cleaned = hex.trim().trim_start_matches('#');
    if cleaned.len() == 6 {
        let r = u8::from_str_radix(&cleaned[0..2], 16).unwrap_or(255);
        let g = u8::from_str_radix(&cleaned[2..4], 16).unwrap_or(255);
        let b = u8::from_str_radix(&cleaned[4..6], 16).unwrap_or(255);
        return [r, g, b];
    }
    [255, 255, 255]
}

pub fn decode_image_safe(path: &Path) -> Result<(DynamicImage, String), String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    if ext == "svg" {
        let svg_bytes =
            fs::read(path).map_err(|e| format!("Falha ao ler arquivo SVG: {}", e))?;
        let opt = resvg::usvg::Options::default();
        let tree = resvg::usvg::Tree::from_data(&svg_bytes, &opt)
            .map_err(|e| format!("SVG inválido ou corrompido: {}", e))?;

        let size = tree.size();
        // Renderiza SVG em boa resolução mínima de 1024px no maior lado se for pequeno
        let max_side = size.width().max(size.height()).max(1.0);
        let scale = if max_side < 1024.0 {
            1024.0 / max_side
        } else if max_side > 4096.0 {
            4096.0 / max_side
        } else {
            1.0
        };

        let width = ((size.width() * scale).round() as u32).clamp(1, 4096);
        let height = ((size.height() * scale).round() as u32).clamp(1, 4096);

        let mut pixmap = resvg::tiny_skia::Pixmap::new(width, height)
            .ok_or_else(|| "Falha ao alocar buffer para renderizar SVG.".to_string())?;

        let transform = resvg::tiny_skia::Transform::from_scale(scale, scale);
        resvg::render(&tree, transform, &mut pixmap.as_mut());

        // tiny-skia usa RGBA premultiplicado -> converte para RGBA reto
        let mut rgba = RgbaImage::new(width, height);
        for (i, pixel) in pixmap.pixels().iter().enumerate() {
            let x = (i as u32) % width;
            let y = (i as u32) / width;
            let c = pixel.demultiply();
            rgba.put_pixel(x, y, Rgba([c.red(), c.green(), c.blue(), c.alpha()]));
        }

        return Ok((DynamicImage::ImageRgba8(rgba), "SVG".to_string()));
    }

    let mut reader = ImageReader::open(path)
        .map_err(|e| format!("Não foi possível abrir a imagem: {}", e))?
        .with_guessed_format()
        .map_err(|e| format!("Formato de imagem não reconhecido: {}", e))?;

    reader.limits(image_decode_limits());

    let fmt_name = reader
        .format()
        .map(|f| format!("{:?}", f).to_ascii_uppercase())
        .unwrap_or_else(|| ext.to_ascii_uppercase());

    let img = reader
        .decode()
        .map_err(|e| format!("Erro ao decodificar imagem (ou excedeu limite seguro): {}", e))?;

    Ok((img, fmt_name))
}

pub fn flatten_alpha_on_rgb(img: &DynamicImage, bg_rgb: [u8; 3]) -> image::RgbImage {
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let mut rgb = image::RgbImage::new(w, h);

    for (x, y, p) in rgba.enumerate_pixels() {
        let a = p[3] as f32 / 255.0;
        let inv = 1.0 - a;
        let r = (p[0] as f32 * a + bg_rgb[0] as f32 * inv).round() as u8;
        let g = (p[1] as f32 * a + bg_rgb[1] as f32 * inv).round() as u8;
        let b = (p[2] as f32 * a + bg_rgb[2] as f32 * inv).round() as u8;
        rgb.put_pixel(x, y, image::Rgb([r, g, b]));
    }

    rgb
}

pub fn encode_image_bytes(
    img: &DynamicImage,
    target_format: &str,
    quality: u8,
    png_compression: &str,
    bg_hex: &str,
) -> Result<(Vec<u8>, &'static str, u32, u32), String> {
    let fmt = target_format.trim().to_ascii_lowercase();
    let mut buffer = Vec::new();

    match fmt.as_str() {
        "jpg" | "jpeg" => {
            let rgb = flatten_alpha_on_rgb(img, parse_hex_rgb(bg_hex));
            let (w, h) = rgb.dimensions();
            let q = quality.clamp(1, 100);
            let encoder = JpegEncoder::new_with_quality(&mut buffer, q);
            encoder
                .write_image(rgb.as_raw(), w, h, image::ExtendedColorType::Rgb8)
                .map_err(|e| format!("Falha ao codificar JPEG: {}", e))?;
            Ok((buffer, "jpg", w, h))
        }
        "png" => {
            let rgba = img.to_rgba8();
            let (w, h) = rgba.dimensions();
            let comp = match png_compression {
                "fast" => CompressionType::Fast,
                "best" => CompressionType::Best,
                _ => CompressionType::Default,
            };
            let encoder = PngEncoder::new_with_quality(&mut buffer, comp, PngFilter::Adaptive);
            encoder
                .write_image(rgba.as_raw(), w, h, image::ExtendedColorType::Rgba8)
                .map_err(|e| format!("Falha ao codificar PNG: {}", e))?;
            Ok((buffer, "png", w, h))
        }
        "webp" => {
            let (w, h) = (img.width(), img.height());
            let mut cursor = Cursor::new(&mut buffer);
            img.write_to(&mut cursor, ImageFormat::WebP)
                .map_err(|e| format!("Falha ao codificar WebP: {}", e))?;
            Ok((buffer, "webp", w, h))
        }
        "bmp" => {
            let (w, h) = (img.width(), img.height());
            let mut cursor = Cursor::new(&mut buffer);
            img.write_to(&mut cursor, ImageFormat::Bmp)
                .map_err(|e| format!("Falha ao codificar BMP: {}", e))?;
            Ok((buffer, "bmp", w, h))
        }
        "tiff" | "tif" => {
            let (w, h) = (img.width(), img.height());
            let mut cursor = Cursor::new(&mut buffer);
            img.write_to(&mut cursor, ImageFormat::Tiff)
                .map_err(|e| format!("Falha ao codificar TIFF: {}", e))?;
            Ok((buffer, "tiff", w, h))
        }
        "gif" => {
            let (w, h) = (img.width(), img.height());
            let mut cursor = Cursor::new(&mut buffer);
            img.write_to(&mut cursor, ImageFormat::Gif)
                .map_err(|e| format!("Falha ao codificar GIF: {}", e))?;
            Ok((buffer, "gif", w, h))
        }
        "ico" => {
            // Especificação ICO exige no máximo 256x256
            let ico_img = if img.width() > 256 || img.height() > 256 {
                img.resize(256, 256, FilterType::Lanczos3)
            } else {
                img.clone()
            };
            let (w, h) = (ico_img.width(), ico_img.height());
            let mut cursor = Cursor::new(&mut buffer);
            ico_img
                .write_to(&mut cursor, ImageFormat::Ico)
                .map_err(|e| format!("Falha ao codificar ICO: {}", e))?;
            Ok((buffer, "ico", w, h))
        }
        other => Err(format!("Formato de saída não suportado: {}", other)),
    }
}

pub fn make_preview_data_url(img: &DynamicImage, max_dim: u32) -> Result<String, String> {
    let preview = if img.width() > max_dim || img.height() > max_dim {
        img.resize(max_dim, max_dim, FilterType::Triangle)
    } else {
        img.clone()
    };

    let mut bytes = Vec::new();
    let rgba = preview.to_rgba8();
    let (w, h) = rgba.dimensions();
    let encoder = PngEncoder::new_with_quality(&mut bytes, CompressionType::Fast, PngFilter::NoFilter);
    encoder
        .write_image(rgba.as_raw(), w, h, image::ExtendedColorType::Rgba8)
        .map_err(|e| format!("Falha ao gerar preview: {}", e))?;

    Ok(format!("data:image/png;base64,{}", BASE64.encode(bytes)))
}

pub fn inspect_single_image(raw_path: &str) -> Result<ImageInfo, String> {
    let canonical = validate_input_file(raw_path)?;
    let raw_bytes = fs::read(&canonical)
        .map_err(|e| format!("Erro ao ler arquivo para inspeção: {}", e))?;
    let size_bytes = raw_bytes.len() as u64;
    let hash = sha256_hex(&raw_bytes);
    let sha256_short = hash.chars().take(12).collect();

    let (img, format) = decode_image_safe(&canonical)?;
    let (width, height) = (img.width(), img.height());
    let has_alpha = img.color().has_alpha();
    let thumbnail_data_url = make_preview_data_url(&img, 180)?;

    let file_name = canonical
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("imagem")
        .to_string();

    Ok(ImageInfo {
        path: canonical.to_string_lossy().to_string(),
        file_name,
        format,
        width,
        height,
        size_bytes,
        has_alpha,
        thumbnail_data_url,
        sha256_short,
    })
}

pub fn run_convert_batch(req: ConvertBatchRequest, app: &AppHandle) -> Result<BatchReport, String> {
    if req.input_paths.is_empty() {
        return Err("Nenhum arquivo na fila para converter.".to_string());
    }

    let output_dir = validate_output_dir(&req.output_dir)?;
    let total = req.input_paths.len();
    let completed = Arc::new(AtomicUsize::new(0));

    let items: Vec<FileProcessResult> = req
        .input_paths
        .par_iter()
        .map(|raw_path| {
            let res = convert_one(raw_path, &output_dir, &req);
            if !res.success {
                if let Some(ref err) = res.error {
                    logger::log_error(
                        "image_engine::convert",
                        err,
                        Some(&format!("arquivo={} | destino=.{}", raw_path, req.target_format)),
                    );
                }
            }
            let done = completed.fetch_add(1, Ordering::SeqCst) + 1;
            let file_label = Path::new(raw_path)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("arquivo")
                .to_string();

            let _ = app.emit(
                "cobalt://batch-progress",
                BatchProgressEvent {
                    mode: "converter".to_string(),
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

fn convert_one(raw_path: &str, output_dir: &Path, req: &ConvertBatchRequest) -> FileProcessResult {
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

    let (mut img, _) = match decode_image_safe(&canonical) {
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

    if req.resize_enabled {
        let mw = req.max_width.unwrap_or(img.width()).clamp(16, 16_000);
        let mh = req.max_height.unwrap_or(img.height()).clamp(16, 16_000);
        if img.width() > mw || img.height() > mh {
            img = img.resize(mw, mh, FilterType::Lanczos3);
        }
    }

    let (encoded, ext, w, h) = match encode_image_bytes(
        &img,
        &req.target_format,
        req.quality,
        &req.png_compression,
        &req.jpeg_bg_color,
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

    let original_stem = canonical
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("imagem");

    let stem = if req.name_suffix.trim().is_empty() {
        original_stem.to_string()
    } else {
        format!("{}{}", original_stem, req.name_suffix.trim())
    };

    let out_path = match resolve_safe_output_path(
        output_dir,
        &stem,
        ext,
        req.overwrite_existing,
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
