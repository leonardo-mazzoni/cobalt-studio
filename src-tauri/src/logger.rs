use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

const MAX_LOG_FILE_BYTES: u64 = 5 * 1024 * 1024; // 5 MB antes de rotacionar

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub timestamp: String,
    pub level: String, // "INFO" | "WARN" | "ERROR"
    pub module: String,
    pub message: String,
    pub details: Option<String>,
}

static LOG_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn lock() -> &'static Mutex<()> {
    LOG_LOCK.get_or_init(|| Mutex::new(()))
}

pub fn logs_dir() -> Result<PathBuf, String> {
    let base = dirs::data_local_dir()
        .ok_or_else(|| "Não foi possível localizar AppData\\Local.".to_string())?;
    let dir = base.join("CobaltStudio").join("logs");
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Falha ao criar pasta de logs: {}", e))?;
    Ok(dir)
}

pub fn log_file_path() -> Result<PathBuf, String> {
    Ok(logs_dir()?.join("cobalt-studio.jsonl"))
}

fn append_entry(level: &str, module: &str, message: &str, details: Option<&str>) {
    let _guard = match lock().lock() {
        Ok(g) => g,
        Err(_) => return,
    };

    let Ok(path) = log_file_path() else {
        return;
    };

    // Rotação simples se exceder 5 MB
    if let Ok(meta) = fs::metadata(&path) {
        if meta.len() > MAX_LOG_FILE_BYTES {
            let backup = path.with_extension("prev.jsonl");
            let _ = fs::remove_file(&backup);
            let _ = fs::rename(&path, &backup);
        }
    }

    let entry = LogEntry {
        timestamp: Utc::now().to_rfc3339(),
        level: level.to_string(),
        module: module.to_string(),
        message: message.to_string(),
        details: details.map(|s| s.to_string()),
    };

    if let Ok(line) = serde_json::to_string(&entry) {
        if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
            let _ = writeln!(file, "{}", line);
        }
    }
}

pub fn log_info(module: &str, message: &str, details: Option<&str>) {
    append_entry("INFO", module, message, details);
}

pub fn log_warn(module: &str, message: &str, details: Option<&str>) {
    append_entry("WARN", module, message, details);
}

pub fn log_error(module: &str, message: &str, details: Option<&str>) {
    append_entry("ERROR", module, message, details);
}

pub fn read_recent_logs(limit: usize) -> Result<Vec<LogEntry>, String> {
    let _guard = lock()
        .lock()
        .map_err(|_| "Falha ao acessar arquivo de logs.".to_string())?;
    let path = log_file_path()?;
    if !path.is_file() {
        return Ok(Vec::new());
    }

    let file = fs::File::open(&path)
        .map_err(|e| format!("Falha ao abrir arquivo de logs: {}", e))?;
    let reader = BufReader::new(file);
    let mut entries: Vec<LogEntry> = reader
        .lines()
        .map_while(Result::ok)
        .filter_map(|line| serde_json::from_str::<LogEntry>(&line).ok())
        .collect();

    if entries.len() > limit {
        entries = entries.split_off(entries.len() - limit);
    }
    entries.reverse(); // Mais recentes primeiro
    Ok(entries)
}

pub fn clear_logs() -> Result<(), String> {
    let _guard = lock()
        .lock()
        .map_err(|_| "Falha ao acessar arquivo de logs.".to_string())?;
    let path = log_file_path()?;
    if path.exists() {
        fs::remove_file(&path)
            .map_err(|e| format!("Falha ao limpar logs: {}", e))?;
    }
    Ok(())
}

pub fn format_diagnostic_report(
    app_version: &str,
    cpu_threads: usize,
    directml_available: bool,
    doc_engines_summary: &str,
) -> Result<String, String> {
    let entries = read_recent_logs(500)?;
    let mut out = String::new();
    out.push_str("============================================================\n");
    out.push_str("COBALT STUDIO — RELATÓRIO DE DIAGNÓSTICO E LOGS\n");
    out.push_str("============================================================\n");
    out.push_str(&format!("Gerado em (UTC): {}\n", Utc::now().to_rfc3339()));
    out.push_str(&format!("Versão do App:   v{}\n", app_version));
    out.push_str(&format!("Sistema:         {} ({})\n", std::env::consts::OS, std::env::consts::ARCH));
    out.push_str(&format!("CPU Threads:     {}\n", cpu_threads));
    out.push_str(&format!("DirectML GPU:    {}\n", if directml_available { "Disponível" } else { "Não detectado" }));
    out.push_str(&format!("Motores Docs:    {}\n", doc_engines_summary));
    out.push_str(&format!("Total de Logs:   {}\n", entries.len()));
    out.push_str("------------------------------------------------------------\n\n");

    if entries.is_empty() {
        out.push_str("(Nenhum registro de log encontrado até o momento.)\n");
    } else {
        for e in entries {
            out.push_str(&format!("[{}] [{}] [{}] {}\n", e.timestamp, e.level, e.module, e.message));
            if let Some(d) = e.details {
                for line in d.lines() {
                    out.push_str(&format!("    | {}\n", line));
                }
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logger_writes_reads_and_formats_diagnostics() {
        log_info("logger::test", "Teste unitário de log local", Some("detalhe=ok"));
        let logs = read_recent_logs(50).expect("read logs");
        assert!(logs.iter().any(|e| e.module == "logger::test"));
        let report = format_diagnostic_report("0.2.5-beta.3", 16, true, "Rust+Edge")
            .expect("format report");
        assert!(report.contains("COBALT STUDIO"));
        assert!(report.contains("logger::test"));
    }
}
