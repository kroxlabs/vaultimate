//! Mises à jour : l'adresse est celle de `plugins.updater.endpoints` dans tauri.conf.json.
//! Tant qu'elle est vide, l'application n'interroge personne. Le module de Tauri vérifie la signature.
use tauri_plugin_updater::{Error, Update, UpdaterExt};

#[derive(serde::Serialize)]
pub struct Available {
    version: String,
    notes: String,
}

async fn find(app: &tauri::AppHandle) -> Result<Option<Update>, String> {
    let updater = match app.updater_builder().timeout(std::time::Duration::from_secs(600)).build() {
        Ok(updater) => updater,
        Err(Error::EmptyEndpoints) => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    updater.check().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn update_check(app: tauri::AppHandle) -> Result<Option<Available>, String> {
    Ok(find(&app).await?.map(|u| Available { version: u.version.clone(), notes: u.body.clone().unwrap_or_default() }))
}

/// Télécharge, installe puis relance l'application.
#[tauri::command]
pub async fn update_install(app: tauri::AppHandle) -> Result<(), String> {
    let update = find(&app).await?.ok_or("Aucune mise à jour à installer.")?;
    update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    app.restart();
}
