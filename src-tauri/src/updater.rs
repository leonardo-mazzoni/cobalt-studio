use crate::logger;
use serde::{Deserialize, Serialize};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Update, UpdaterExt};
use url::Url;

const STABLE_LATEST_JSON_URL: &str =
    "https://github.com/leonardo-mazzoni/cobalt-studio/releases/latest/download/latest.json";
const GITHUB_RELEASES_API_URL: &str =
    "https://api.github.com/repos/leonardo-mazzoni/cobalt-studio/releases?per_page=15";
const ALLOWED_RELEASE_URL_PREFIX: &str =
    "https://github.com/leonardo-mazzoni/cobalt-studio/releases/";

static PENDING_UPDATE: OnceLock<Mutex<Option<Update>>> = OnceLock::new();

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelUpdateInfo {
    pub available: bool,
    pub current_version: String,
    pub target_version: Option<String>,
    pub channel: String,
    pub is_prerelease: bool,
    pub is_downgrade: bool,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadProgress {
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
    pub stage: String, // "downloading" | "finished"
}

#[derive(Debug, Deserialize)]
struct GhReleaseAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Debug, Deserialize)]
struct GhRelease {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<GhReleaseAsset>,
}

fn pending_store() -> &'static Mutex<Option<Update>> {
    PENDING_UPDATE.get_or_init(|| Mutex::new(None))
}

pub fn validate_trusted_release_url(raw: &str) -> Result<Url, String> {
    if !raw.starts_with(ALLOWED_RELEASE_URL_PREFIX) {
        return Err(format!(
            "Endpoint de atualização rejeitado por segurança (fora do repositório oficial): {}",
            raw
        ));
    }
    Url::parse(raw).map_err(|e| format!("URL de atualização inválida: {}", e))
}

async fn resolve_endpoint_for_channel(channel: &str) -> Result<(Url, bool), String> {
    if channel != "beta" {
        let url = validate_trusted_release_url(STABLE_LATEST_JSON_URL)?;
        return Ok((url, false));
    }

    let client = reqwest::Client::builder()
        .user_agent("CobaltStudio-Updater")
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("Falha ao inicializar cliente HTTP do updater: {}", e))?;

    let resp = client
        .get(GITHUB_RELEASES_API_URL)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Sem conexão com a API do GitHub: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!(
            "GitHub API retornou HTTP {} ao consultar releases.",
            resp.status().as_u16()
        ));
    }

    let body_text = resp
        .text()
        .await
        .map_err(|e| format!("Falha ao ler resposta da API do GitHub: {}", e))?;

    let releases: Vec<GhRelease> = serde_json::from_str(&body_text)
        .map_err(|e| format!("Resposta inválida da API de Releases do GitHub: {}", e))?;

    // Seleciona a release publicada com MAIOR SemVer (incluindo Pre-release/Beta) que contenha latest.json,
    // garantindo que hotfixes antigos (ex: v0.2.2) nunca sobrescrevam uma beta mais nova (ex: v0.2.5-beta.2).
    let mut best: Option<(semver::Version, Url, bool)> = None;
    for rel in releases {
        if rel.draft {
            continue;
        }
        if let Some(asset) = rel.assets.iter().find(|a| a.name == "latest.json") {
            let url = validate_trusted_release_url(&asset.browser_download_url)?;
            let is_pre = rel.prerelease || rel.tag_name.contains('-');
            if let Ok(ver) = semver::Version::parse(rel.tag_name.trim_start_matches('v')) {
                let is_newer = best.as_ref().map(|(bv, _, _)| ver > *bv).unwrap_or(true);
                if is_newer {
                    best = Some((ver, url, is_pre));
                }
            } else if best.is_none() {
                return Ok((url, is_pre));
            }
        }
    }

    if let Some((_, url, is_pre)) = best {
        return Ok((url, is_pre));
    }

    // Fallback seguro para o canal estável se nenhuma pre-release tiver latest.json
    let url = validate_trusted_release_url(STABLE_LATEST_JSON_URL)?;
    Ok((url, false))
}

pub async fn check_update_by_channel(
    channel: &str,
    allow_channel_switch: bool,
    app: &AppHandle,
) -> Result<ChannelUpdateInfo, String> {
    let norm_channel = if channel.eq_ignore_ascii_case("beta") {
        "beta"
    } else {
        "stable"
    };

    let current_ver = app.package_info().version.clone();
    let (endpoint_url, is_pre) = resolve_endpoint_for_channel(norm_channel).await?;

    let mut builder = app
        .updater_builder()
        .endpoints(vec![endpoint_url])
        .map_err(|e| format!("Falha ao configurar endpoint do updater: {}", e))?;

    if allow_channel_switch {
        builder = builder.version_comparator(|current, remote| remote.version != current);
    }

    let updater = builder
        .build()
        .map_err(|e| format!("Falha ao construir updater assinado: {}", e))?;

    let maybe_update = updater.check().await.map_err(|e| {
        let msg = format!("Falha ao verificar atualização: {}", e);
        logger::log_error(
            "updater::check_channel",
            &msg,
            Some(&format!("canal={} | current=v{}", norm_channel, current_ver)),
        );
        msg
    })?;

    if let Some(update) = maybe_update {
        logger::log_info(
            "updater::check_channel",
            &format!("Atualização v{} encontrada no canal {}.", update.version, norm_channel),
            None,
        );
        let target_ver_str = update.version.clone();
        let is_downgrade = semver::Version::parse(&target_ver_str)
            .map(|tv| tv < current_ver)
            .unwrap_or(false);
        let target_is_pre = is_pre || target_ver_str.contains('-');
        let notes = update.body.clone();
        let pub_date = update.date.map(|d| d.to_string());

        if let Ok(mut guard) = pending_store().lock() {
            *guard = Some(update);
        }

        return Ok(ChannelUpdateInfo {
            available: true,
            current_version: current_ver.to_string(),
            target_version: Some(target_ver_str),
            channel: norm_channel.to_string(),
            is_prerelease: target_is_pre,
            is_downgrade,
            notes,
            pub_date,
        });
    }

    if let Ok(mut guard) = pending_store().lock() {
        *guard = None;
    }

    Ok(ChannelUpdateInfo {
        available: false,
        current_version: current_ver.to_string(),
        target_version: None,
        channel: norm_channel.to_string(),
        is_prerelease: current_ver.to_string().contains('-'),
        is_downgrade: false,
        notes: None,
        pub_date: None,
    })
}

pub async fn install_pending_channel_update(app: &AppHandle) -> Result<(), String> {
    let update = {
        let mut guard = pending_store()
            .lock()
            .map_err(|_| "Estado do updater bloqueado.".to_string())?;
        guard
            .take()
            .ok_or_else(|| "Nenhuma atualização pendente. Clique em Verificar no GitHub primeiro.".to_string())?
    };

    let app_for_progress = app.clone();
    let app_for_finish = app.clone();
    let mut downloaded: u64 = 0;

    update
        .download_and_install(
            move |chunk_len, content_len| {
                downloaded += chunk_len as u64;
                let total = content_len.unwrap_or(0);
                let percent = if total > 0 {
                    ((downloaded.saturating_mul(100)) / total).min(100) as u8
                } else {
                    0
                };
                let _ = app_for_progress.emit(
                    "cobalt://update-download-progress",
                    UpdateDownloadProgress {
                        downloaded_bytes: downloaded,
                        total_bytes: total,
                        percent,
                        stage: "downloading".to_string(),
                    },
                );
            },
            move || {
                let _ = app_for_finish.emit(
                    "cobalt://update-download-progress",
                    UpdateDownloadProgress {
                        downloaded_bytes: 0,
                        total_bytes: 0,
                        percent: 100,
                        stage: "finished".to_string(),
                    },
                );
            },
        )
        .await
        .map_err(|e| format!("Falha ao baixar/validar assinatura Ed25519 do update: {}", e))?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn updater_enforces_official_github_repo_allowlist() {
        assert!(validate_trusted_release_url(STABLE_LATEST_JSON_URL).is_ok());
        assert!(validate_trusted_release_url(
            "https://github.com/leonardo-mazzoni/cobalt-studio/releases/download/v0.2.5-beta.2/latest.json"
        )
        .is_ok());
        assert!(validate_trusted_release_url("https://evil.example.com/latest.json").is_err());
        assert!(validate_trusted_release_url(
            "https://github.com/other-user/cobalt-studio/releases/latest/download/latest.json"
        )
        .is_err());
    }
}
