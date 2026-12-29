use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Write;
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Copy)]
pub struct ModelSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub category: &'static str, // "background_removal" | "upscale"
    pub description: &'static str,
    pub license: &'static str,
    pub vram_estimate: &'static str,
    pub approx_mb: u32,
    pub file_name: &'static str,
    pub download_url: &'static str,
    pub sha256: &'static str,
    pub recommended: bool,
}

pub const MODEL_CATALOG: &[ModelSpec] = &[
    ModelSpec {
        id: "birefnet-lite",
        name: "BiRefNet Lite (FP16)",
        category: "background_removal",
        description: "Remoção de fundo rápida e precisa. Excelente equilíbrio entre velocidade, qualidade de recorte e baixo uso de VRAM.",
        license: "MIT (Uso Comercial Livre)",
        vram_estimate: "~2.0 GB VRAM",
        approx_mb: 109,
        file_name: "birefnet_lite_fp16.onnx",
        download_url: "https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/main/onnx/model_fp16.onnx",
        sha256: "d39b897ceb16ae654c1731f3dba0cf9b368d9cae74b5a57459b455cc8bfec402",
        recommended: true,
    },
    ModelSpec {
        id: "ben2-base",
        name: "BEN2 Base (FP16)",
        category: "background_removal",
        description: "Refinamento guiado por confiança (CGM). Excelente para produtos, bordas suaves, transparências e lotes rápidos.",
        license: "MIT (Uso Comercial Livre)",
        vram_estimate: "~3.0 GB VRAM",
        approx_mb: 209,
        file_name: "ben2_base_fp16.onnx",
        download_url: "https://huggingface.co/onnx-community/BEN2-ONNX/resolve/main/onnx/model_fp16.onnx",
        sha256: "dfdc25f421f32a0d1268e0f2ff2153d340e8f1d52d3dd16f5dc33c1ce85cedf1",
        recommended: false,
    },
    ModelSpec {
        id: "birefnet-full",
        name: "BiRefNet Full (FP16)",
        category: "background_removal",
        description: "Qualidade máxima de estúdio para recortes difíceis (cabelo, vidro, reflexos e detalhes finos de produtos).",
        license: "MIT (Uso Comercial Livre)",
        vram_estimate: "~4.0 GB VRAM",
        approx_mb: 467,
        file_name: "birefnet_full_fp16.onnx",
        download_url: "https://huggingface.co/onnx-community/BiRefNet-ONNX/resolve/main/onnx/model_fp16.onnx",
        sha256: "3654c741eb80bd926ada8fed1713b506ccf8d30eb1f6487e87eb9f234f33df09",
        recommended: false,
    },
    ModelSpec {
        id: "swin2sr-x2",
        name: "Swin2SR Upscaler 2×",
        category: "upscale",
        description: "Aumenta a resolução das fotos em 2× com nitidez preservando rótulos e texturas (processamento em blocos seguros).",
        license: "Apache 2.0 (Uso Comercial Livre)",
        vram_estimate: "~1.5 GB VRAM",
        approx_mb: 52,
        file_name: "swin2sr_x2.onnx",
        download_url: "https://huggingface.co/Xenova/swin2SR-classical-sr-x2-64/resolve/main/onnx/model.onnx",
        sha256: "6dde3fe2440543ccae7c40d175609f83c18aeaa3d8456745c4329ef97ae744bd",
        recommended: true,
    },
    ModelSpec {
        id: "lama-inpaint",
        name: "LaMa Borracha Mágica (FP32)",
        category: "inpaint",
        description: "Apaga fios, sujeira, etiquetas, reflexos e objetos indesejados pintando sobre a foto e reconstruindo a textura localmente.",
        license: "Apache 2.0 (Uso Comercial Livre)",
        vram_estimate: "~1.5 GB VRAM",
        approx_mb: 198,
        file_name: "lama_fp32.onnx",
        download_url: "https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx",
        sha256: "1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6",
        recommended: true,
    },
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub id: String,
    pub name: String,
    pub category: String,
    pub description: String,
    pub license: String,
    pub vram_estimate: String,
    pub approx_mb: u32,
    pub installed: bool,
    pub installed_bytes: u64,
    pub local_path: Option<String>,
    pub sha256_short: String,
    pub recommended: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDownloadProgress {
    pub model_id: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
    pub stage: String, // "downloading" | "verifying" | "done" | "error"
}

pub fn models_dir() -> Result<PathBuf, String> {
    let base = dirs::data_local_dir()
        .ok_or_else(|| "Não foi possível localizar a pasta AppData\\Local.".to_string())?;
    let dir = base.join("CobaltStudio").join("models");
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Falha ao criar pasta de modelos: {}", e))?;
    Ok(dir)
}

pub fn find_model_spec(model_id: &str) -> Result<&'static ModelSpec, String> {
    MODEL_CATALOG
        .iter()
        .find(|m| m.id == model_id)
        .ok_or_else(|| format!("Modelo desconhecido: {}", model_id))
}

pub fn get_installed_model_path(model_id: &str) -> Result<PathBuf, String> {
    let spec = find_model_spec(model_id)?;
    let path = models_dir()?.join(spec.file_name);
    if !path.is_file() {
        return Err(format!(
            "O modelo '{}' ainda não foi baixado. Baixe-o na aba Modelos & VRAM primeiro.",
            spec.name
        ));
    }
    Ok(path)
}

pub fn list_models_status() -> Result<Vec<ModelStatus>, String> {
    let dir = models_dir()?;
    let mut out = Vec::with_capacity(MODEL_CATALOG.len());

    for spec in MODEL_CATALOG {
        let path = dir.join(spec.file_name);
        let meta = fs::metadata(&path).ok();
        let installed = meta.as_ref().map(|m| m.is_file() && m.len() > 1024).unwrap_or(false);
        let installed_bytes = meta.map(|m| m.len()).unwrap_or(0);

        out.push(ModelStatus {
            id: spec.id.to_string(),
            name: spec.name.to_string(),
            category: spec.category.to_string(),
            description: spec.description.to_string(),
            license: spec.license.to_string(),
            vram_estimate: spec.vram_estimate.to_string(),
            approx_mb: spec.approx_mb,
            installed,
            installed_bytes,
            local_path: if installed {
                Some(path.to_string_lossy().to_string())
            } else {
                None
            },
            sha256_short: spec.sha256.chars().take(12).collect(),
            recommended: spec.recommended,
        });
    }

    Ok(out)
}

pub async fn download_model(model_id: &str, app: &AppHandle) -> Result<ModelStatus, String> {
    let spec = find_model_spec(model_id)?;

    if !spec.download_url.starts_with("https://huggingface.co/") {
        return Err("URL de modelo fora da lista confiável (HTTPS Hugging Face).".to_string());
    }

    let dir = models_dir()?;
    let target_path = dir.join(spec.file_name);
    let part_path = dir.join(format!("{}.cobalt.part", spec.file_name));

    let client = reqwest::Client::builder()
        .user_agent("CobaltStudio/0.2.0")
        .connect_timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Falha ao inicializar cliente HTTP: {}", e))?;

    let response = client
        .get(spec.download_url)
        .send()
        .await
        .map_err(|e| format!("Falha ao conectar ao Hugging Face (verifique sua internet): {}", e))?;

    if !response.status().is_success() {
        return Err(format!(
            "Download recusado pelo servidor (HTTP {}).",
            response.status().as_u16()
        ));
    }

    let total_bytes = response
        .content_length()
        .unwrap_or((spec.approx_mb as u64) * 1024 * 1024);

    let mut file = File::create(&part_path)
        .map_err(|e| format!("Falha ao criar arquivo temporário do modelo: {}", e))?;

    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();
    let mut stream = response.bytes_stream();

    let _ = app.emit(
        "cobalt://model-download-progress",
        ModelDownloadProgress {
            model_id: spec.id.to_string(),
            downloaded_bytes: 0,
            total_bytes,
            percent: 0,
            stage: "downloading".to_string(),
        },
    );

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = fs::remove_file(&part_path);
                return Err(format!("Conexão interrompida durante o download: {}", e));
            }
        };

        if let Err(e) = file.write_all(&chunk) {
            drop(file);
            let _ = fs::remove_file(&part_path);
            return Err(format!("Falha ao gravar modelo no disco: {}", e));
        }

        hasher.update(&chunk);
        downloaded += chunk.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(120) {
            let pct = if total_bytes > 0 {
                ((downloaded.saturating_mul(100)) / total_bytes).min(99) as u8
            } else {
                0
            };
            let _ = app.emit(
                "cobalt://model-download-progress",
                ModelDownloadProgress {
                    model_id: spec.id.to_string(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    percent: pct,
                    stage: "downloading".to_string(),
                },
            );
            last_emit = Instant::now();
        }
    }

    file.sync_all()
        .map_err(|e| format!("Falha ao finalizar gravação do modelo: {}", e))?;
    drop(file);

    let _ = app.emit(
        "cobalt://model-download-progress",
        ModelDownloadProgress {
            model_id: spec.id.to_string(),
            downloaded_bytes: downloaded,
            total_bytes: downloaded,
            percent: 99,
            stage: "verifying".to_string(),
        },
    );

    // Validação criptográfica obrigatória SHA-256 antes de ativar o modelo
    let computed_hash: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{:02x}", b))
        .collect();

    if computed_hash != spec.sha256 {
        let _ = fs::remove_file(&part_path);
        return Err(format!(
            "Falha de integridade SHA-256! Arquivo corrompido ou adulterado (esperado {}, obtido {}). Download descartado.",
            &spec.sha256[..12],
            &computed_hash[..12]
        ));
    }

    if target_path.exists() {
        let _ = fs::remove_file(&target_path);
    }

    fs::rename(&part_path, &target_path).map_err(|e| {
        let _ = fs::remove_file(&part_path);
        format!("Falha ao instalar modelo verificado: {}", e)
    })?;

    let _ = app.emit(
        "cobalt://model-download-progress",
        ModelDownloadProgress {
            model_id: spec.id.to_string(),
            downloaded_bytes: downloaded,
            total_bytes: downloaded,
            percent: 100,
            stage: "done".to_string(),
        },
    );

    Ok(ModelStatus {
        id: spec.id.to_string(),
        name: spec.name.to_string(),
        category: spec.category.to_string(),
        description: spec.description.to_string(),
        license: spec.license.to_string(),
        vram_estimate: spec.vram_estimate.to_string(),
        approx_mb: spec.approx_mb,
        installed: true,
        installed_bytes: downloaded,
        local_path: Some(target_path.to_string_lossy().to_string()),
        sha256_short: spec.sha256.chars().take(12).collect(),
        recommended: spec.recommended,
    })
}

pub fn delete_model(model_id: &str) -> Result<(), String> {
    let spec = find_model_spec(model_id)?;
    let path = models_dir()?.join(spec.file_name);
    if path.exists() {
        fs::remove_file(&path)
            .map_err(|e| format!("Não foi possível excluir o modelo: {}", e))?;
    }
    Ok(())
}
