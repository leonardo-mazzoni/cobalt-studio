use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const MAX_IMAGE_DIMENSION: u32 = 24_000;
pub const MAX_DECODE_ALLOC_BYTES: u64 = 512 * 1024 * 1024; // 512 MB guard contra decompression bombs
pub const MAX_INPUT_FILE_BYTES: u64 = 150 * 1024 * 1024; // 150 MB por arquivo

const ALLOWED_INPUT_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "bmp", "tif", "tiff", "gif", "ico", "qoi", "svg",
];

const WINDOWS_RESERVED_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

pub fn validate_input_file(raw_path: &str) -> Result<PathBuf, String> {
    if raw_path.trim().is_empty() {
        return Err("Caminho de arquivo vazio.".to_string());
    }

    let path = PathBuf::from(raw_path);
    let canonical = fs::canonicalize(&path)
        .map_err(|_| format!("Arquivo não encontrado ou inacessível: {}", raw_path))?;

    let metadata = fs::metadata(&canonical)
        .map_err(|e| format!("Falha ao ler metadados do arquivo: {}", e))?;

    if !metadata.is_file() {
        return Err("O caminho selecionado não é um arquivo regular.".to_string());
    }

    if metadata.len() == 0 {
        return Err("O arquivo está vazio (0 bytes).".to_string());
    }

    if metadata.len() > MAX_INPUT_FILE_BYTES {
        return Err(format!(
            "Arquivo excede o limite de segurança de {} MB.",
            MAX_INPUT_FILE_BYTES / (1024 * 1024)
        ));
    }

    let ext = canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    if !ALLOWED_INPUT_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!("Formato de entrada não suportado ou bloqueado: .{}", ext));
    }

    Ok(canonical)
}

pub fn validate_output_dir(raw_dir: &str) -> Result<PathBuf, String> {
    if raw_dir.trim().is_empty() {
        return Err("Pasta de destino não informada.".to_string());
    }

    let path = PathBuf::from(raw_dir);
    if !path.exists() {
        fs::create_dir_all(&path)
            .map_err(|e| format!("Não foi possível criar a pasta de destino: {}", e))?;
    }

    let canonical = fs::canonicalize(&path)
        .map_err(|e| format!("Pasta de destino inválida: {}", e))?;

    if !canonical.is_dir() {
        return Err("O destino selecionado não é um diretório.".to_string());
    }

    Ok(canonical)
}

pub fn sanitize_filename_stem(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'))
        .collect();

    let trimmed = cleaned.trim().trim_matches('.').to_string();
    let mut safe = if trimmed.is_empty() {
        "imagem".to_string()
    } else {
        trimmed
    };

    if safe.len() > 120 {
        safe.truncate(120);
    }

    let upper = safe.to_ascii_uppercase();
    if WINDOWS_RESERVED_NAMES.contains(&upper.as_str()) {
        safe = format!("_{}", safe);
    }

    safe
}

pub fn resolve_safe_output_path(
    output_dir: &Path,
    stem: &str,
    ext: &str,
    overwrite: bool,
    source_canonical: &Path,
) -> Result<PathBuf, String> {
    let safe_stem = sanitize_filename_stem(stem);
    let safe_ext = ext.trim().trim_start_matches('.').to_ascii_lowercase();

    let mut candidate = output_dir.join(format!("{}.{}", safe_stem, safe_ext));

    // Nunca sobrescrever o arquivo original de entrada para proteger os originais do usuário
    let is_same_as_source = |p: &Path| -> bool {
        fs::canonicalize(p)
            .map(|c| c == source_canonical)
            .unwrap_or(false)
    };

    if (!overwrite && candidate.exists()) || is_same_as_source(&candidate) {
        let mut idx: u32 = 1;
        loop {
            let next = output_dir.join(format!("{}_{}.{}", safe_stem, idx, safe_ext));
            if (!next.exists() || (overwrite && !is_same_as_source(&next))) && !is_same_as_source(&next) {
                candidate = next;
                break;
            }
            idx += 1;
            if idx > 9999 {
                return Err("Muitos arquivos com o mesmo nome na pasta de destino.".to_string());
            }
        }
    }

    Ok(candidate)
}

/// Escrita atômica: grava em arquivo temporário na mesma pasta, dá flush e renomeia,
/// evitando arquivos corrompidos em caso de queda de energia ou cancelamento.
pub fn atomic_write_bytes(target: &Path, data: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "Caminho de destino inválido.".to_string())?;

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);

    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("output");

    let tmp_path = parent.join(format!(".{}.{}.cobalt.tmp", file_name, nonce));

    let write_res = (|| -> Result<(), String> {
        let mut file = File::create(&tmp_path)
            .map_err(|e| format!("Falha ao criar arquivo temporário: {}", e))?;
        file.write_all(data)
            .map_err(|e| format!("Falha ao gravar dados: {}", e))?;
        file.sync_all()
            .map_err(|e| format!("Falha ao sincronizar arquivo em disco: {}", e))?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(err);
    }

    // No Windows, rename falha se o destino já existir (quando overwrite=true)
    if target.exists() {
        let _ = fs::remove_file(target);
    }

    fs::rename(&tmp_path, target).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Falha ao finalizar gravação atômica: {}", e)
    })?;

    Ok(())
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    digest.iter().map(|b| format!("{:02x}", b)).collect()
}

pub fn image_decode_limits() -> image::Limits {
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_IMAGE_DIMENSION);
    limits.max_image_height = Some(MAX_IMAGE_DIMENSION);
    limits.max_alloc = Some(MAX_DECODE_ALLOC_BYTES);
    limits
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_blocks_traversal_and_reserved_windows_names() {
        assert_eq!(sanitize_filename_stem("..\\..\\evil:file*name?"), "evilfilename");
        assert_eq!(sanitize_filename_stem("CON"), "_CON");
        assert_eq!(sanitize_filename_stem("nul"), "_nul");
        assert_eq!(sanitize_filename_stem("   ...  "), "imagem");
        assert_eq!(sanitize_filename_stem("produto_01-ok"), "produto_01-ok");
    }

    #[test]
    fn atomic_write_and_sha256_integrity() {
        let tmp_dir = std::env::temp_dir().join("cobalt_studio_test_security");
        let _ = fs::create_dir_all(&tmp_dir);
        let target = tmp_dir.join("atomic_check.bin");
        let payload = b"cobalt-studio-security-test-payload";

        atomic_write_bytes(&target, payload).expect("atomic write should succeed");
        let read_back = fs::read(&target).expect("file should exist");
        assert_eq!(read_back, payload);
        assert_eq!(sha256_hex(&read_back).len(), 64);

        // Proteção contra sobrescrita do arquivo original
        let canonical = fs::canonicalize(&target).unwrap();
        let safe_out = resolve_safe_output_path(&tmp_dir, "atomic_check", "bin", true, &canonical)
            .expect("should resolve alternate name");
        assert_ne!(safe_out, target);

        let _ = fs::remove_dir_all(&tmp_dir);
    }
}
