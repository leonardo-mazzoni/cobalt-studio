use crate::engines::image_engine::{
    decode_image_safe, flatten_alpha_on_rgb, BatchProgressEvent, BatchReport, FileProcessResult,
};
use crate::security::{
    atomic_write_bytes, resolve_safe_output_path, sanitize_filename_stem, sha256_hex,
    validate_input_file, validate_output_dir, MAX_INPUT_FILE_BYTES,
};
use image::codecs::jpeg::JpegEncoder;
use image::ImageEncoder;
use lopdf::{dictionary, Document, Object, ObjectId, Stream};
use pulldown_cmark::{html as md_html, Options as MdOptions, Parser as MdParser};
use quick_xml::events::Event as XmlEvent;
use quick_xml::Reader as XmlReader;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const ALLOWED_DOC_EXTENSIONS: &[&str] = &[
    "pdf", "docx", "doc", "pptx", "ppt", "xlsx", "xls", "odt", "ods", "odp", "rtf", "md",
    "markdown", "html", "htm", "txt",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocEnginesStatus {
    pub rust_native_pdf: bool,
    pub edge_headless_available: bool,
    pub edge_path: Option<String>,
    pub libreoffice_available: bool,
    pub libreoffice_path: Option<String>,
    pub pandoc_available: bool,
    pub pandoc_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocInfo {
    pub path: String,
    pub file_name: String,
    pub format: String,
    pub size_bytes: u64,
    pub page_count: Option<usize>,
    pub sha256_short: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocConvertBatchRequest {
    pub input_paths: Vec<String>,
    pub output_dir: String,
    pub target_format: String, // "pdf" | "docx" | "html" | "txt" | "md"
    pub overwrite_existing: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImagesToPdfRequest {
    pub input_paths: Vec<String>,
    pub output_dir: String,
    pub output_name: String,
    pub page_mode: String, // "a4" | "fit"
    pub overwrite_existing: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergePdfsRequest {
    pub input_paths: Vec<String>,
    pub output_dir: String,
    pub output_name: String,
    pub overwrite_existing: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitPdfRequest {
    pub input_path: String,
    pub output_dir: String,
    pub page_ranges: String, // "all" ou "1-3, 5"
    pub overwrite_existing: bool,
}

pub fn validate_doc_file(raw_path: &str) -> Result<PathBuf, String> {
    if raw_path.trim().is_empty() {
        return Err("Caminho de documento vazio.".to_string());
    }
    let canonical = fs::canonicalize(PathBuf::from(raw_path))
        .map_err(|_| format!("Documento não encontrado ou inacessível: {}", raw_path))?;
    let meta = fs::metadata(&canonical)
        .map_err(|e| format!("Falha ao ler metadados do documento: {}", e))?;
    if !meta.is_file() {
        return Err("O caminho não é um arquivo regular.".to_string());
    }
    if meta.len() == 0 {
        return Err("O documento está vazio (0 bytes).".to_string());
    }
    if meta.len() > MAX_INPUT_FILE_BYTES {
        return Err("O documento excede o limite seguro de 150 MB.".to_string());
    }
    let ext = canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !ALLOWED_DOC_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!("Formato de documento não suportado: .{}", ext));
    }
    Ok(canonical)
}

fn find_executable(candidates: &[&str], cmd_name: &str) -> Option<PathBuf> {
    for c in candidates {
        let p = PathBuf::from(c);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let p = dir.join(cmd_name);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

pub fn detect_libreoffice() -> Option<PathBuf> {
    find_executable(
        &[
            "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
            "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
        ],
        "soffice.exe",
    )
}

pub fn detect_edge_headless() -> Option<PathBuf> {
    find_executable(
        &[
            "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
            "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
            "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
            "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        ],
        "msedge.exe",
    )
}

pub fn detect_pandoc() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = vec![
        PathBuf::from("C:\\Program Files\\Pandoc\\pandoc.exe"),
        PathBuf::from("C:\\Program Files (x86)\\Pandoc\\pandoc.exe"),
    ];
    if let Some(local) = dirs::data_local_dir() {
        candidates.push(local.join("Pandoc").join("pandoc.exe"));
        candidates.push(local.join("CobaltStudio").join("tools").join("pandoc").join("pandoc.exe"));
    }
    for p in candidates {
        if p.is_file() {
            return Some(p);
        }
    }
    find_executable(&[], "pandoc.exe")
}

pub fn get_doc_engines_status() -> DocEnginesStatus {
    let edge = detect_edge_headless();
    let lo = detect_libreoffice();
    let pandoc = detect_pandoc();
    DocEnginesStatus {
        rust_native_pdf: true,
        edge_headless_available: edge.is_some(),
        edge_path: edge.map(|p| p.to_string_lossy().to_string()),
        libreoffice_available: lo.is_some(),
        libreoffice_path: lo.map(|p| p.to_string_lossy().to_string()),
        pandoc_available: pandoc.is_some(),
        pandoc_path: pandoc.map(|p| p.to_string_lossy().to_string()),
    }
}

pub fn inspect_single_document(raw_path: &str) -> Result<DocInfo, String> {
    let canonical = validate_doc_file(raw_path)?;
    let bytes = fs::read(&canonical).map_err(|e| format!("Erro ao ler documento: {}", e))?;
    let size_bytes = bytes.len() as u64;
    let sha256_short = sha256_hex(&bytes).chars().take(12).collect();

    let ext = canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_uppercase())
        .unwrap_or_else(|| "DOC".to_string());

    let page_count = if ext == "PDF" {
        Document::load_mem(&bytes).ok().map(|d| d.get_pages().len())
    } else {
        None
    };

    let file_name = canonical
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("documento")
        .to_string();

    Ok(DocInfo {
        path: canonical.to_string_lossy().to_string(),
        file_name,
        format: ext,
        size_bytes,
        page_count,
        sha256_short,
    })
}

// === FERRAMENTAS PDF 100% NATIVAS EM RUST (lopdf) ===

pub fn run_images_to_pdf(req: ImagesToPdfRequest) -> Result<FileProcessResult, String> {
    if req.input_paths.is_empty() {
        return Err("Nenhuma imagem selecionada para criar o PDF.".to_string());
    }
    let output_dir = validate_output_dir(&req.output_dir)?;

    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let mut page_ids: Vec<Object> = Vec::new();
    let mut total_input_bytes = 0u64;
    let first_source = validate_input_file(&req.input_paths[0])?;

    for raw_path in &req.input_paths {
        let canonical = validate_input_file(raw_path)?;
        total_input_bytes += fs::metadata(&canonical).map(|m| m.len()).unwrap_or(0);
        let (img, _) = decode_image_safe(&canonical)?;
        let rgb = flatten_alpha_on_rgb(&img, [255, 255, 255]);
        let (iw, ih) = rgb.dimensions();

        let mut jpeg_bytes = Vec::new();
        let enc = JpegEncoder::new_with_quality(&mut jpeg_bytes, 90);
        enc.write_image(rgb.as_raw(), iw, ih, image::ExtendedColorType::Rgb8)
            .map_err(|e| format!("Falha ao codificar imagem para PDF: {}", e))?;

        let (page_w, page_h, draw_w, draw_h, draw_x, draw_y) = if req.page_mode == "a4" {
            let pw = 595.28_f32;
            let ph = 841.89_f32;
            let margin = 32.0_f32;
            let avail_w = pw - margin * 2.0;
            let avail_h = ph - margin * 2.0;
            let scale = (avail_w / iw as f32).min(avail_h / ih as f32);
            let dw = iw as f32 * scale;
            let dh = ih as f32 * scale;
            let dx = (pw - dw) / 2.0;
            let dy = (ph - dh) / 2.0;
            (pw, ph, dw, dh, dx, dy)
        } else {
            // Ajusta página ao tamanho da imagem em pontos (96 DPI -> 72 pt)
            let pw = (iw as f32 * 0.75).clamp(72.0, 4000.0);
            let ph = (ih as f32 * 0.75).clamp(72.0, 4000.0);
            (pw, ph, pw, ph, 0.0, 0.0)
        };

        let img_stream = Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => iw as i64,
                "Height" => ih as i64,
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
                "Filter" => "DCTDecode",
            },
            jpeg_bytes,
        );
        let img_id = doc.add_object(img_stream);

        let content_ops = format!(
            "q {:.2} 0 0 {:.2} {:.2} {:.2} cm /Im1 Do Q",
            draw_w, draw_h, draw_x, draw_y
        );
        let content_id = doc.add_object(Stream::new(dictionary! {}, content_ops.into_bytes()));

        let resources_id = doc.add_object(dictionary! {
            "XObject" => dictionary! {
                "Im1" => img_id,
            },
        });

        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), page_w.into(), page_h.into()],
            "Resources" => resources_id,
            "Contents" => content_id,
        });
        page_ids.push(page_id.into());
    }

    let count = page_ids.len() as i64;
    doc.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages",
            "Kids" => page_ids,
            "Count" => count,
        }),
    );

    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    doc.trailer.set("Root", catalog_id);

    let mut pdf_bytes = Vec::new();
    doc.save_to(&mut pdf_bytes)
        .map_err(|e| format!("Falha ao serializar PDF: {}", e))?;

    let stem = if req.output_name.trim().is_empty() {
        "imagens_unidas".to_string()
    } else {
        sanitize_filename_stem(&req.output_name)
    };
    let out_path = resolve_safe_output_path(
        &output_dir,
        &stem,
        "pdf",
        req.overwrite_existing,
        &first_source,
    )?;

    let hash = sha256_hex(&pdf_bytes);
    let out_len = pdf_bytes.len() as u64;
    atomic_write_bytes(&out_path, &pdf_bytes)?;

    Ok(FileProcessResult {
        input_path: first_source.to_string_lossy().to_string(),
        output_path: Some(out_path.to_string_lossy().to_string()),
        input_bytes: total_input_bytes,
        output_bytes: out_len,
        width: req.input_paths.len() as u32,
        height: 0,
        sha256: Some(hash),
        success: true,
        error: None,
    })
}

pub fn run_merge_pdfs(req: MergePdfsRequest) -> Result<FileProcessResult, String> {
    if req.input_paths.len() < 2 {
        return Err("Selecione pelo menos 2 arquivos PDF para juntar.".to_string());
    }
    let output_dir = validate_output_dir(&req.output_dir)?;

    let mut docs = Vec::new();
    let mut total_input_bytes = 0u64;
    let first_source = validate_doc_file(&req.input_paths[0])?;

    for raw in &req.input_paths {
        let canonical = validate_doc_file(raw)?;
        total_input_bytes += fs::metadata(&canonical).map(|m| m.len()).unwrap_or(0);
        let d = Document::load(&canonical)
            .map_err(|e| format!("Falha ao abrir PDF '{}': {}", canonical.display(), e))?;
        docs.push(d);
    }

    let mut max_id = 1u32;
    let mut documents_pages: BTreeMap<ObjectId, Object> = BTreeMap::new();
    let mut documents_objects: BTreeMap<ObjectId, Object> = BTreeMap::new();
    let mut merged = Document::with_version("1.5");

    for mut doc in docs {
        doc.renumber_objects_with(max_id);
        max_id = doc.max_id + 1;

        for (_, object_id) in doc.get_pages() {
            if let Ok(obj) = doc.get_object(object_id) {
                documents_pages.insert(object_id, obj.to_owned());
            }
        }
        documents_objects.extend(doc.objects);
    }

    let mut catalog_object: Option<(ObjectId, Object)> = None;
    let mut pages_object: Option<(ObjectId, Object)> = None;

    for (object_id, object) in documents_objects.iter() {
        match object.type_name().unwrap_or("") {
            "Catalog" => {
                catalog_object = Some((
                    if let Some((id, _)) = catalog_object { id } else { *object_id },
                    object.clone(),
                ));
            }
            "Pages" => {
                if let Ok(dictionary) = object.as_dict() {
                    let mut dictionary = dictionary.clone();
                    if let Some((_, ref obj)) = pages_object {
                        if let Ok(old_dict) = obj.as_dict() {
                            dictionary.extend(old_dict);
                        }
                    }
                    pages_object = Some((
                        if let Some((id, _)) = pages_object { id } else { *object_id },
                        Object::Dictionary(dictionary),
                    ));
                }
            }
            "Page" | "Outlines" | "Outline" => {}
            _ => {
                merged.objects.insert(*object_id, object.clone());
            }
        }
    }

    let (pages_id, pages_obj) =
        pages_object.ok_or_else(|| "Estrutura /Pages não encontrada nos PDFs.".to_string())?;
    let (catalog_id, catalog_obj) =
        catalog_object.ok_or_else(|| "Estrutura /Catalog não encontrada nos PDFs.".to_string())?;

    for (object_id, object) in documents_pages.iter() {
        if let Ok(dictionary) = object.as_dict() {
            let mut dictionary = dictionary.clone();
            dictionary.set("Parent", pages_id);
            merged.objects.insert(*object_id, Object::Dictionary(dictionary));
        }
    }

    if let Ok(dictionary) = pages_obj.as_dict() {
        let mut dictionary = dictionary.clone();
        dictionary.set("Count", documents_pages.len() as u32);
        dictionary.set(
            "Kids",
            documents_pages
                .keys()
                .map(|&id| Object::Reference(id))
                .collect::<Vec<_>>(),
        );
        merged.objects.insert(pages_id, Object::Dictionary(dictionary));
    }

    if let Ok(dictionary) = catalog_obj.as_dict() {
        let mut dictionary = dictionary.clone();
        dictionary.set("Pages", pages_id);
        dictionary.remove(b"Outlines");
        merged.objects.insert(catalog_id, Object::Dictionary(dictionary));
    }

    merged.trailer.set("Root", catalog_id);
    merged.max_id = merged.objects.len() as u32;
    merged.renumber_objects();
    merged.adjust_zero_pages();

    let mut pdf_bytes = Vec::new();
    merged
        .save_to(&mut pdf_bytes)
        .map_err(|e| format!("Falha ao salvar PDF unido: {}", e))?;

    let stem = if req.output_name.trim().is_empty() {
        "pdfs_unidos".to_string()
    } else {
        sanitize_filename_stem(&req.output_name)
    };
    let out_path = resolve_safe_output_path(
        &output_dir,
        &stem,
        "pdf",
        req.overwrite_existing,
        &first_source,
    )?;

    let hash = sha256_hex(&pdf_bytes);
    let out_len = pdf_bytes.len() as u64;
    atomic_write_bytes(&out_path, &pdf_bytes)?;

    Ok(FileProcessResult {
        input_path: first_source.to_string_lossy().to_string(),
        output_path: Some(out_path.to_string_lossy().to_string()),
        input_bytes: total_input_bytes,
        output_bytes: out_len,
        width: documents_pages.len() as u32,
        height: 0,
        sha256: Some(hash),
        success: true,
        error: None,
    })
}

fn parse_page_selection(spec: &str, total_pages: u32) -> Result<Vec<u32>, String> {
    let mut selected = Vec::new();
    for part in spec.split(',') {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some((a, b)) = trimmed.split_once('-') {
            let start: u32 = a.trim().parse().map_err(|_| format!("Página inválida: {}", a))?;
            let end: u32 = b.trim().parse().map_err(|_| format!("Página inválida: {}", b))?;
            if start == 0 || end == 0 || start > end || end > total_pages {
                return Err(format!(
                    "Intervalo {}-{} fora do limite (1..{}).",
                    start, end, total_pages
                ));
            }
            for p in start..=end {
                if !selected.contains(&p) {
                    selected.push(p);
                }
            }
        } else {
            let p: u32 = trimmed
                .parse()
                .map_err(|_| format!("Número de página inválido: {}", trimmed))?;
            if p == 0 || p > total_pages {
                return Err(format!("Página {} fora do limite (1..{}).", p, total_pages));
            }
            if !selected.contains(&p) {
                selected.push(p);
            }
        }
    }
    if selected.is_empty() {
        return Err("Nenhuma página válida informada.".to_string());
    }
    Ok(selected)
}

pub fn run_split_pdf(req: SplitPdfRequest) -> Result<BatchReport, String> {
    let canonical = validate_doc_file(&req.input_path)?;
    let output_dir = validate_output_dir(&req.output_dir)?;
    let input_bytes = fs::metadata(&canonical).map(|m| m.len()).unwrap_or(0);
    let source_doc = Document::load(&canonical)
        .map_err(|e| format!("Falha ao abrir PDF para dividir: {}", e))?;

    let total_pages = source_doc.get_pages().len() as u32;
    if total_pages == 0 {
        return Err("O PDF não possui páginas.".to_string());
    }

    let orig_stem = canonical
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("documento");

    let mut items = Vec::new();
    let mode = req.page_ranges.trim().to_ascii_lowercase();

    if mode.is_empty() || mode == "all" {
        for page in 1..=total_pages {
            let mut copy = source_doc.clone();
            let to_delete: Vec<u32> = (1..=total_pages).filter(|&p| p != page).collect();
            copy.delete_pages(&to_delete);
            copy.prune_objects();

            let mut out_buf = Vec::new();
            copy.save_to(&mut out_buf)
                .map_err(|e| format!("Falha ao salvar página {}: {}", page, e))?;

            let stem = format!("{}_pag_{:03}", orig_stem, page);
            let out_path = resolve_safe_output_path(
                &output_dir,
                &stem,
                "pdf",
                req.overwrite_existing,
                &canonical,
            )?;
            let hash = sha256_hex(&out_buf);
            let len = out_buf.len() as u64;
            atomic_write_bytes(&out_path, &out_buf)?;

            items.push(FileProcessResult {
                input_path: canonical.to_string_lossy().to_string(),
                output_path: Some(out_path.to_string_lossy().to_string()),
                input_bytes: input_bytes / (total_pages as u64).max(1),
                output_bytes: len,
                width: 1,
                height: 0,
                sha256: Some(hash),
                success: true,
                error: None,
            });
        }
    } else {
        let keep = parse_page_selection(&req.page_ranges, total_pages)?;
        let mut copy = source_doc.clone();
        let to_delete: Vec<u32> = (1..=total_pages).filter(|p| !keep.contains(p)).collect();
        copy.delete_pages(&to_delete);
        copy.prune_objects();

        let mut out_buf = Vec::new();
        copy.save_to(&mut out_buf)
            .map_err(|e| format!("Falha ao extrair páginas do PDF: {}", e))?;

        let stem = format!("{}_extraido", orig_stem);
        let out_path = resolve_safe_output_path(
            &output_dir,
            &stem,
            "pdf",
            req.overwrite_existing,
            &canonical,
        )?;
        let hash = sha256_hex(&out_buf);
        let len = out_buf.len() as u64;
        atomic_write_bytes(&out_path, &out_buf)?;

        items.push(FileProcessResult {
            input_path: canonical.to_string_lossy().to_string(),
            output_path: Some(out_path.to_string_lossy().to_string()),
            input_bytes,
            output_bytes: len,
            width: keep.len() as u32,
            height: 0,
            sha256: Some(hash),
            success: true,
            error: None,
        });
    }

    let total = items.len();
    let total_output_bytes: u64 = items.iter().map(|i| i.output_bytes).sum();
    Ok(BatchReport {
        total,
        succeeded: total,
        failed: 0,
        total_input_bytes: input_bytes,
        total_output_bytes,
        output_dir: output_dir.to_string_lossy().to_string(),
        items,
    })
}

// === EXTRATORES E ESCRITORES NATIVOS (OOXML DOCX/PPTX, PDF, MD, HTML, TXT) ===

fn escape_xml(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn extract_docx_paragraphs(path: &Path) -> Result<Vec<String>, String> {
    let file = File::open(path).map_err(|e| format!("Falha ao abrir DOCX: {}", e))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("DOCX inválido: {}", e))?;
    let mut xml_file = archive
        .by_name("word/document.xml")
        .map_err(|_| "Arquivo word/document.xml não encontrado no DOCX.".to_string())?;
    let mut xml_content = String::new();
    xml_file
        .read_to_string(&mut xml_content)
        .map_err(|e| format!("Erro ao ler XML do DOCX: {}", e))?;

    let mut reader = XmlReader::from_str(&xml_content);
    let mut paragraphs = Vec::new();
    let mut current = String::new();
    let mut in_text = false;

    loop {
        match reader.read_event() {
            Ok(XmlEvent::Start(e)) => {
                if e.local_name().as_ref() == b"t" {
                    in_text = true;
                }
            }
            Ok(XmlEvent::Text(e)) if in_text => {
                if let Ok(t) = e.unescape() {
                    current.push_str(&t);
                }
            }
            Ok(XmlEvent::End(e)) => {
                let name = e.local_name();
                if name.as_ref() == b"t" {
                    in_text = false;
                } else if name.as_ref() == b"p" {
                    let trimmed = current.trim().to_string();
                    if !trimmed.is_empty() {
                        paragraphs.push(trimmed);
                    }
                    current.clear();
                }
            }
            Ok(XmlEvent::Eof) => break,
            Err(e) => return Err(format!("Erro ao interpretar XML do DOCX: {}", e)),
            _ => {}
        }
    }
    Ok(paragraphs)
}

fn extract_pptx_slides(path: &Path) -> Result<Vec<(usize, Vec<String>)>, String> {
    let file = File::open(path).map_err(|e| format!("Falha ao abrir PPTX: {}", e))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("PPTX inválido: {}", e))?;

    let mut slide_entries: Vec<(usize, String)> = Vec::new();
    for i in 0..archive.len() {
        if let Ok(entry) = archive.by_index(i) {
            let name = entry.name().to_string();
            if name.starts_with("ppt/slides/slide") && name.ends_with(".xml") {
                let num_str = name
                    .trim_start_matches("ppt/slides/slide")
                    .trim_end_matches(".xml");
                if let Ok(num) = num_str.parse::<usize>() {
                    slide_entries.push((num, name));
                }
            }
        }
    }
    slide_entries.sort_by_key(|(n, _)| *n);

    let mut slides = Vec::new();
    for (num, name) in slide_entries {
        let mut xml_file = archive
            .by_name(&name)
            .map_err(|e| format!("Erro ao abrir slide {}: {}", num, e))?;
        let mut xml = String::new();
        xml_file
            .read_to_string(&mut xml)
            .map_err(|e| format!("Erro ao ler slide {}: {}", num, e))?;

        let mut reader = XmlReader::from_str(&xml);
        let mut lines = Vec::new();
        let mut current = String::new();
        let mut in_text = false;

        loop {
            match reader.read_event() {
                Ok(XmlEvent::Start(e)) if e.local_name().as_ref() == b"t" => in_text = true,
                Ok(XmlEvent::Text(e)) if in_text => {
                    if let Ok(t) = e.unescape() {
                        current.push_str(&t);
                    }
                }
                Ok(XmlEvent::End(e)) => {
                    let lname = e.local_name();
                    if lname.as_ref() == b"t" {
                        in_text = false;
                    } else if lname.as_ref() == b"p" {
                        let trimmed = current.trim().to_string();
                        if !trimmed.is_empty() {
                            lines.push(trimmed);
                        }
                        current.clear();
                    }
                }
                Ok(XmlEvent::Eof) => break,
                Err(_) => break,
                _ => {}
            }
        }
        slides.push((num, lines));
    }

    Ok(slides)
}

fn extract_pdf_text(path: &Path) -> Result<String, String> {
    let doc = Document::load(path).map_err(|e| format!("Falha ao abrir PDF: {}", e))?;
    let pages: Vec<u32> = doc.get_pages().keys().copied().collect();
    if pages.is_empty() {
        return Ok(String::new());
    }
    let text = doc
        .extract_text(&pages)
        .unwrap_or_else(|_| String::new());
    Ok(text)
}

fn build_minimal_docx(paragraphs: &[String]) -> Result<Vec<u8>, String> {
    let mut cursor = Cursor::new(Vec::new());
    let mut zip = ZipWriter::new(&mut cursor);
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let content_types = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>"#;

    let rels = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"#;

    let mut body_xml = String::new();
    for p in paragraphs {
        body_xml.push_str("<w:p><w:r><w:t xml:space=\"preserve\">");
        body_xml.push_str(&escape_xml(p));
        body_xml.push_str("</w:t></w:r></w:p>");
    }

    let document_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>{}<w:sectPr/></w:body>
</w:document>"#,
        body_xml
    );

    zip.start_file("[Content_Types].xml", opts)
        .map_err(|e| format!("Falha ao iniciar Content_Types DOCX: {}", e))?;
    zip.write_all(content_types.as_bytes())
        .map_err(|e| format!("Falha ao gravar Content_Types DOCX: {}", e))?;

    zip.start_file("_rels/.rels", opts)
        .map_err(|e| format!("Falha ao iniciar rels DOCX: {}", e))?;
    zip.write_all(rels.as_bytes())
        .map_err(|e| format!("Falha ao gravar rels DOCX: {}", e))?;

    zip.start_file("word/document.xml", opts)
        .map_err(|e| format!("Falha ao iniciar document.xml DOCX: {}", e))?;
    zip.write_all(document_xml.as_bytes())
        .map_err(|e| format!("Falha ao gravar document.xml DOCX: {}", e))?;

    zip.finish()
        .map_err(|e| format!("Falha ao finalizar arquivo DOCX: {}", e))?;

    Ok(cursor.into_inner())
}

fn wrap_styled_html(title: &str, body_html: &str) -> String {
    format!(
        r#"<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8" />
<title>{}</title>
<style>
  body {{ font-family: "Segoe UI", Inter, Arial, sans-serif; color: #111827; line-height: 1.6; max-width: 820px; margin: 36px auto; padding: 0 24px; }}
  h1, h2, h3 {{ color: #0f172a; margin-top: 1.4em; }}
  pre, code {{ font-family: Consolas, monospace; background: #f1f5f9; border-radius: 4px; padding: 2px 6px; }}
  pre {{ padding: 12px; overflow-x: auto; }}
  table {{ border-collapse: collapse; width: 100%; margin: 16px 0; }}
  th, td {{ border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }}
  .slide {{ border: 1px solid #e2e8f0; border-radius: 10px; padding: 20px; margin-bottom: 24px; page-break-inside: avoid; }}
  .slide-num {{ font-size: 11px; color: #2563eb; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 8px; }}
</style>
</head>
<body>
{}
</body>
</html>"#,
        escape_html(title),
        body_html
    )
}

fn strip_html_tags(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    for ch in html.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

fn render_html_to_pdf_via_edge(html_content: &str) -> Result<Vec<u8>, String> {
    let edge = detect_edge_headless().ok_or_else(|| {
        "Nem LibreOffice nem Edge Headless foram encontrados para gerar PDF.".to_string()
    })?;

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_dir = std::env::temp_dir().join(format!("cobalt_edge_pdf_{}", nonce));
    fs::create_dir_all(&tmp_dir)
        .map_err(|e| format!("Falha ao criar pasta temporária PDF: {}", e))?;

    let profile_dir = tmp_dir.join("profile");
    fs::create_dir_all(&profile_dir)
        .map_err(|e| format!("Falha ao criar perfil isolado Edge: {}", e))?;

    let html_path = tmp_dir.join("source.html");
    let pdf_path = tmp_dir.join("output.pdf");
    fs::write(&html_path, html_content)
        .map_err(|e| format!("Falha ao gravar HTML temporário: {}", e))?;

    let html_url = format!(
        "file:///{}",
        html_path.to_string_lossy().replace('\\', "/")
    );

    let status = Command::new(&edge)
        .args([
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--no-first-run",
            &format!("--user-data-dir={}", profile_dir.to_string_lossy()),
            "--no-pdf-header-footer",
            &format!("--print-to-pdf={}", pdf_path.to_string_lossy()),
            &html_url,
        ])
        .status()
        .map_err(|e| format!("Falha ao executar Edge Headless: {}", e))?;

    let result = if status.success() && pdf_path.is_file() {
        fs::read(&pdf_path).map_err(|e| format!("Falha ao ler PDF gerado: {}", e))
    } else {
        Err("Edge Headless não conseguiu gerar o PDF.".to_string())
    };

    let _ = fs::remove_dir_all(&tmp_dir);
    result
}

fn convert_via_libreoffice(
    soffice: &Path,
    input: &Path,
    target_fmt: &str,
) -> Result<Vec<u8>, String> {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let work_dir = std::env::temp_dir().join(format!("cobalt_lo_{}", nonce));
    let profile_dir = work_dir.join("profile");
    let out_dir = work_dir.join("out");
    fs::create_dir_all(&profile_dir).and_then(|_| fs::create_dir_all(&out_dir))
        .map_err(|e| format!("Falha ao preparar diretório temporário do LibreOffice: {}", e))?;

    let profile_url = format!(
        "file:///{}",
        profile_dir.to_string_lossy().replace('\\', "/")
    );

    let src_ext = input
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    let mut cmd = Command::new(soffice);
    cmd.arg(format!("-env:UserInstallation={}", profile_url))
        .arg("--headless")
        .arg("--norestore");

    if src_ext == "pdf" && target_fmt == "docx" {
        cmd.arg("--infilter=writer_pdf_import");
    }

    cmd.arg("--convert-to")
        .arg(target_fmt)
        .arg("--outdir")
        .arg(&out_dir)
        .arg(input);

    let output = cmd
        .output()
        .map_err(|e| format!("Falha ao executar LibreOffice: {}", e))?;

    let res = if output.status.success() {
        let produced = fs::read_dir(&out_dir)
            .ok()
            .and_then(|mut it| it.find_map(|e| e.ok().map(|x| x.path())))
            .ok_or_else(|| "LibreOffice concluiu sem gerar arquivo de saída.".to_string())?;
        fs::read(&produced).map_err(|e| format!("Falha ao ler arquivo convertido: {}", e))
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        Err(format!("LibreOffice retornou erro: {}", stderr.trim()))
    };

    let _ = fs::remove_dir_all(&work_dir);
    res
}

fn convert_single_document(
    canonical: &Path,
    target_fmt: &str,
) -> Result<Vec<u8>, String> {
    let src_ext = canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let dst = target_fmt.trim().to_ascii_lowercase();
    let title = canonical
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Documento");

    // 1. Se LibreOffice estiver instalado e envolver formatos Office (DOCX/PPTX/XLSX/ODT/RTF/PDF), usa LibreOffice (layout fiel!)
    let office_exts = ["docx", "doc", "pptx", "ppt", "xlsx", "xls", "odt", "ods", "odp", "rtf"];
    if let Some(lo) = detect_libreoffice() {
        if office_exts.contains(&src_ext.as_str()) || office_exts.contains(&dst.as_str()) {
            if let Ok(bytes) = convert_via_libreoffice(&lo, canonical, &dst) {
                return Ok(bytes);
            }
        }
    }

    // 2. Pipeline 100% Nativo Rust (+ Windows Edge Headless para PDF)
    match (src_ext.as_str(), dst.as_str()) {
        ("md" | "markdown", "html") => {
            let md = fs::read_to_string(canonical).map_err(|e| e.to_string())?;
            let parser = MdParser::new_ext(&md, MdOptions::all());
            let mut body = String::new();
            md_html::push_html(&mut body, parser);
            Ok(wrap_styled_html(title, &body).into_bytes())
        }
        ("md" | "markdown", "txt") => {
            let md = fs::read_to_string(canonical).map_err(|e| e.to_string())?;
            Ok(md.into_bytes())
        }
        ("md" | "markdown", "pdf") => {
            let md = fs::read_to_string(canonical).map_err(|e| e.to_string())?;
            let parser = MdParser::new_ext(&md, MdOptions::all());
            let mut body = String::new();
            md_html::push_html(&mut body, parser);
            let full_html = wrap_styled_html(title, &body);
            render_html_to_pdf_via_edge(&full_html)
        }
        ("md" | "markdown" | "txt", "docx") => {
            let text = fs::read_to_string(canonical).map_err(|e| e.to_string())?;
            let paras: Vec<String> = text.lines().map(|l| l.to_string()).collect();
            build_minimal_docx(&paras)
        }
        ("txt", "html") => {
            let txt = fs::read_to_string(canonical).map_err(|e| e.to_string())?;
            let body = txt
                .lines()
                .map(|l| format!("<p>{}</p>", escape_html(l)))
                .collect::<Vec<_>>()
                .join("\n");
            Ok(wrap_styled_html(title, &body).into_bytes())
        }
        ("txt", "pdf") => {
            let txt = fs::read_to_string(canonical).map_err(|e| e.to_string())?;
            let body = format!("<pre>{}</pre>", escape_html(&txt));
            render_html_to_pdf_via_edge(&wrap_styled_html(title, &body))
        }
        ("html" | "htm", "txt" | "md") => {
            let html = fs::read_to_string(canonical).map_err(|e| e.to_string())?;
            Ok(strip_html_tags(&html).into_bytes())
        }
        ("html" | "htm", "docx") => {
            let html = fs::read_to_string(canonical).map_err(|e| e.to_string())?;
            let plain = strip_html_tags(&html);
            let paras: Vec<String> = plain.lines().map(|l| l.to_string()).collect();
            build_minimal_docx(&paras)
        }
        ("html" | "htm", "pdf") => {
            let html = fs::read_to_string(canonical).map_err(|e| e.to_string())?;
            render_html_to_pdf_via_edge(&html)
        }
        ("docx", "txt" | "md") => {
            let paras = extract_docx_paragraphs(canonical)?;
            Ok(paras.join("\n\n").into_bytes())
        }
        ("docx", "html") => {
            let paras = extract_docx_paragraphs(canonical)?;
            let body = paras
                .iter()
                .map(|p| format!("<p>{}</p>", escape_html(p)))
                .collect::<Vec<_>>()
                .join("\n");
            Ok(wrap_styled_html(title, &body).into_bytes())
        }
        ("docx", "pdf") => {
            let paras = extract_docx_paragraphs(canonical)?;
            let body = paras
                .iter()
                .map(|p| format!("<p>{}</p>", escape_html(p)))
                .collect::<Vec<_>>()
                .join("\n");
            render_html_to_pdf_via_edge(&wrap_styled_html(title, &body))
        }
        ("pptx", "txt" | "md") => {
            let slides = extract_pptx_slides(canonical)?;
            let mut out = String::new();
            for (n, lines) in slides {
                out.push_str(&format!("## Slide {}\n{}\n\n", n, lines.join("\n")));
            }
            Ok(out.into_bytes())
        }
        ("pptx", "html" | "pdf") => {
            let slides = extract_pptx_slides(canonical)?;
            let mut body = String::new();
            for (n, lines) in slides {
                let inner = lines
                    .iter()
                    .map(|l| format!("<p>{}</p>", escape_html(l)))
                    .collect::<Vec<_>>()
                    .join("\n");
                body.push_str(&format!(
                    "<div class=\"slide\"><div class=\"slide-num\">Slide {}</div>{}</div>",
                    n, inner
                ));
            }
            let full = wrap_styled_html(title, &body);
            if dst == "pdf" {
                render_html_to_pdf_via_edge(&full)
            } else {
                Ok(full.into_bytes())
            }
        }
        ("pdf", "txt" | "md") => {
            let txt = extract_pdf_text(canonical)?;
            Ok(txt.into_bytes())
        }
        ("pdf", "html") => {
            let txt = extract_pdf_text(canonical)?;
            let body = txt
                .lines()
                .map(|l| format!("<p>{}</p>", escape_html(l)))
                .collect::<Vec<_>>()
                .join("\n");
            Ok(wrap_styled_html(title, &body).into_bytes())
        }
        ("pdf", "docx") => {
            let txt = extract_pdf_text(canonical)?;
            let paras: Vec<String> = if txt.trim().is_empty() {
                vec!["(PDF baseado em imagem sem camada de texto selecionável)".to_string()]
            } else {
                txt.lines()
                    .map(|l| l.trim().to_string())
                    .filter(|l| !l.is_empty())
                    .collect()
            };
            build_minimal_docx(&paras)
        }
        _ => Err(format!(
            "Conversão .{} → .{} requer LibreOffice instalado para fidelidade de layout (instale via 'winget install TheDocumentFoundation.LibreOffice').",
            src_ext, dst
        )),
    }
}

pub fn run_convert_documents_batch(
    req: DocConvertBatchRequest,
    app: &AppHandle,
) -> Result<BatchReport, String> {
    if req.input_paths.is_empty() {
        return Err("Nenhum documento na fila para converter.".to_string());
    }
    let output_dir = validate_output_dir(&req.output_dir)?;
    let total = req.input_paths.len();
    let mut items = Vec::with_capacity(total);

    for (idx, raw) in req.input_paths.iter().enumerate() {
        let res = convert_doc_one(raw, &output_dir, &req.target_format, req.overwrite_existing);
        let label = Path::new(raw)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("documento")
            .to_string();

        let _ = app.emit(
            "cobalt://batch-progress",
            BatchProgressEvent {
                mode: "documents".to_string(),
                completed: idx + 1,
                total,
                current_file: label,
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

fn convert_doc_one(
    raw_path: &str,
    output_dir: &Path,
    target_fmt: &str,
    overwrite: bool,
) -> FileProcessResult {
    let canonical = match validate_doc_file(raw_path) {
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
    let converted = match convert_single_document(&canonical, target_fmt) {
        Ok(b) => b,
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

    let orig_stem = canonical
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("documento");
    let ext = target_fmt.trim().trim_start_matches('.').to_ascii_lowercase();

    let out_path = match resolve_safe_output_path(output_dir, orig_stem, &ext, overwrite, &canonical)
    {
        Ok(p) => p,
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

    let hash = sha256_hex(&converted);
    let out_len = converted.len() as u64;

    if let Err(e) = atomic_write_bytes(&out_path, &converted) {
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
        };
    }

    FileProcessResult {
        input_path: canonical.to_string_lossy().to_string(),
        output_path: Some(out_path.to_string_lossy().to_string()),
        input_bytes,
        output_bytes: out_len,
        width: 0,
        height: 0,
        sha256: Some(hash),
        success: true,
        error: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_docx_md_html_and_pdf_tools_end_to_end() {
        let tmp = std::env::temp_dir().join("cobalt_studio_doc_tests");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        // 1) Markdown -> HTML & DOCX
        let md_path = tmp.join("relatorio.md");
        fs::write(&md_path, "# Cobalt Studio\n\nConversao local 100% offline.\n").unwrap();

        let html_bytes = convert_single_document(&md_path, "html").expect("md -> html");
        let html_str = String::from_utf8(html_bytes).unwrap();
        assert!(html_str.contains("<h1>Cobalt Studio</h1>"));

        let docx_bytes = convert_single_document(&md_path, "docx").expect("md -> docx");
        let docx_path = tmp.join("relatorio.docx");
        fs::write(&docx_path, &docx_bytes).unwrap();

        // 2) DOCX -> TXT (valida leitura OOXML nativa em Rust)
        let txt_bytes = convert_single_document(&docx_path, "txt").expect("docx -> txt");
        let txt_str = String::from_utf8(txt_bytes).unwrap();
        assert!(txt_str.contains("Cobalt Studio"));

        // 2.5) DOCX -> PDF (Edge Headless com perfil isolado ou LibreOffice) + PDF -> DOCX
        if detect_edge_headless().is_some() || detect_libreoffice().is_some() {
            let pdf_bytes = convert_single_document(&docx_path, "pdf").expect("docx -> pdf");
            assert!(pdf_bytes.starts_with(b"%PDF"));
            let gen_pdf_path = tmp.join("relatorio_gerado.pdf");
            fs::write(&gen_pdf_path, &pdf_bytes).unwrap();
            let roundtrip_docx =
                convert_single_document(&gen_pdf_path, "docx").expect("pdf -> docx");
            assert!(roundtrip_docx.starts_with(b"PK")); // ZIP/OOXML válido
        }

        // 3) Imagens -> PDF + Merge PDFs + Split PDF (100% lopdf nativo)
        let img1 = Path::new("..\\assets\\cobalt-logo.jpg");
        let img2 = Path::new("..\\src\\assets\\cobalt-logo.png");
        let pdf1_res = run_images_to_pdf(ImagesToPdfRequest {
            input_paths: vec![img1.to_string_lossy().to_string()],
            output_dir: tmp.to_string_lossy().to_string(),
            output_name: "parte1".to_string(),
            page_mode: "a4".to_string(),
            overwrite_existing: true,
        })
        .expect("images_to_pdf parte1");
        let pdf2_res = run_images_to_pdf(ImagesToPdfRequest {
            input_paths: vec![img2.to_string_lossy().to_string()],
            output_dir: tmp.to_string_lossy().to_string(),
            output_name: "parte2".to_string(),
            page_mode: "fit".to_string(),
            overwrite_existing: true,
        })
        .expect("images_to_pdf parte2");

        let merged = run_merge_pdfs(MergePdfsRequest {
            input_paths: vec![
                pdf1_res.output_path.clone().unwrap(),
                pdf2_res.output_path.clone().unwrap(),
            ],
            output_dir: tmp.to_string_lossy().to_string(),
            output_name: "unido".to_string(),
            overwrite_existing: true,
        })
        .expect("merge_pdfs");
        assert_eq!(merged.width, 2); // 2 páginas unidas!

        let split_report = run_split_pdf(SplitPdfRequest {
            input_path: merged.output_path.unwrap(),
            output_dir: tmp.to_string_lossy().to_string(),
            page_ranges: "all".to_string(),
            overwrite_existing: true,
        })
        .expect("split_pdf");
        assert_eq!(split_report.succeeded, 2);

        let _ = fs::remove_dir_all(&tmp);
    }
}
