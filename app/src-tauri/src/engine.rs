//! Mode moteur : le serveur MCP continue de tourner fenêtre fermée (zone de notification) et peut démarrer avec Windows.
//! Deux réglages, un seul endroit (Connecteurs). Aucun service à installer : tout est dans l'app.
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Manager, WindowEvent};

#[derive(Serialize, Deserialize, Clone, Copy, Default, Debug, PartialEq)]
pub struct Engine { pub background: bool, pub autostart: bool }

/// Lu par le gestionnaire de fermeture de fenêtre.
pub static BACKGROUND: AtomicBool = AtomicBool::new(false);

fn file(app: &tauri::AppHandle) -> Option<std::path::PathBuf> { app.path().app_config_dir().ok().map(|d| d.join("engine.json")) }
pub fn load(app: &tauri::AppHandle) -> Engine {
    let e: Engine = file(app).and_then(|f| std::fs::read_to_string(f).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    BACKGROUND.store(e.background, Ordering::Relaxed); e
}
fn save(app: &tauri::AppHandle, e: Engine) -> Result<(), String> {
    let f = file(app).ok_or("dossier de configuration introuvable")?;
    if let Some(d) = f.parent() { std::fs::create_dir_all(d).map_err(|x| x.to_string())?; }
    std::fs::write(f, serde_json::to_string(&e).map_err(|x| x.to_string())?).map_err(|x| x.to_string())
}

/// Démarrage avec Windows : clé « Run » de l'utilisateur (pas besoin de droits administrateur).
fn set_autostart(on: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let mut c = std::process::Command::new("reg");
        if on { c.args(["add", key, "/v", "Vaultimate", "/t", "REG_SZ", "/d", &format!("\"{}\" --hidden", exe.display()), "/f"]); }
        else { c.args(["delete", key, "/v", "Vaultimate", "/f"]); }
        let out = c.creation_flags(0x0800_0000).output().map_err(|e| e.to_string())?;
        if !on || out.status.success() { return Ok(()); }
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    #[cfg(not(windows))]
    { let _ = on; Err("démarrage automatique disponible sous Windows seulement".into()) }
}

#[tauri::command]
pub fn engine_get(app: tauri::AppHandle) -> Engine { load(&app) }
#[tauri::command]
pub fn engine_set(app: tauri::AppHandle, background: bool, autostart: bool) -> Result<Engine, String> {
    // Démarrer avec Windows n'a de sens que si le moteur reste actif en arrière-plan.
    let autostart = autostart && background;
    set_autostart(autostart).or_else(|e| if autostart { Err(e) } else { Ok(()) })?;
    let e = Engine { background, autostart }; save(&app, e)?; BACKGROUND.store(background, Ordering::Relaxed); Ok(e)
}

fn show(app: &tauri::AppHandle) { if let Some(w) = app.get_webview_window("main") { let _ = w.show(); let _ = w.unminimize(); let _ = w.set_focus(); } }

/// Icône de la zone de notification (Ouvrir / Quitter) et masquage à la fermeture quand le mode moteur est actif.
pub fn install(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    let open = MenuItem::with_id(app, "open", "Ouvrir Vaultimate", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quitter (arrête le moteur)", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut b = TrayIconBuilder::new().tooltip("Vaultimate").menu(&menu).show_menu_on_left_click(false)
        .on_menu_event(|a, ev| match ev.id.as_ref() { "open" => show(a), "quit" => a.exit(0), _ => {} })
        .on_tray_icon_event(|t, ev| if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev { show(t.app_handle()); });
    if let Some(i) = app.default_window_icon() { b = b.icon(i.clone()); }
    b.build(app)?;
    if let Some(w) = app.get_webview_window("main") {
        let w2 = w.clone();
        w.on_window_event(move |ev| if let WindowEvent::CloseRequested { api, .. } = ev { if BACKGROUND.load(Ordering::Relaxed) { api.prevent_close(); let _ = w2.hide(); } });
        if load(app.handle()).background && std::env::args().any(|a| a == "--hidden") { let _ = w.hide(); }
    }
    Ok(())
}
