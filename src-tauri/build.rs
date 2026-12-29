use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn find_directml_dll() -> Option<PathBuf> {
    // 1. Procura no diretório target/<profile>/ (onde ort-sys copy-dylibs grava)
    if let Ok(out_dir) = env::var("OUT_DIR") {
        let mut p = PathBuf::from(out_dir);
        for _ in 0..4 {
            let candidate = p.join("DirectML.dll");
            if candidate.is_file() {
                return Some(candidate);
            }
            if !p.pop() {
                break;
            }
        }
    }

    // 2. Fallback: procura no cache local do ort.pyke.io (Windows)
    if let Ok(local_app_data) = env::var("LOCALAPPDATA") {
        let cache_root = Path::new(&local_app_data).join("ort.pyke.io");
        if let Some(found) = find_file_recursive(&cache_root, "DirectML.dll", 5) {
            return Some(found);
        }
    }

    // 3. Fallback final: DirectML.dll nativo do Windows System32
    let sys_dml = PathBuf::from("C:\\Windows\\System32\\DirectML.dll");
    if sys_dml.is_file() {
        return Some(sys_dml);
    }

    None
}

fn find_file_recursive(dir: &Path, target: &str, depth: usize) -> Option<PathBuf> {
    if depth == 0 || !dir.is_dir() {
        return None;
    }
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() && path.file_name().and_then(|n| n.to_str()) == Some(target) {
            return Some(path);
        } else if path.is_dir() {
            if let Some(found) = find_file_recursive(&path, target, depth - 1) {
                return Some(found);
            }
        }
    }
    None
}

fn main() {
    #[cfg(target_os = "windows")]
    {
        let res_dir = Path::new("resources");
        let _ = fs::create_dir_all(res_dir);
        let dst = res_dir.join("DirectML.dll");
        if let Some(src) = find_directml_dll() {
            let should_copy = match (fs::metadata(&src), fs::metadata(&dst)) {
                (Ok(sm), Ok(dm)) => sm.len() != dm.len(),
                (Ok(_), Err(_)) => true,
                _ => false,
            };
            if should_copy {
                let _ = fs::copy(&src, &dst);
            }
        }
    }

    tauri_build::build()
}
