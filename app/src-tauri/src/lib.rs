mod direct;
mod hardware;
mod engine;
mod motioncmp;
mod rhythm;
mod tempo;
mod look;
mod sfx;
mod ocr;
mod audio;
mod dev;
mod ext;
mod studio;
mod worktree;
mod mcp;
mod chatproc;
mod cli;
mod codex;
mod connect;
mod models;
mod poster;
mod studiofs;
mod studioinstall;
mod rushes;
mod transcribe;
mod voiceover;
mod musique;
mod cover;
mod face;
mod charclip;
mod attach;
mod derush;
mod quality;
mod sync;
mod reframe;
mod cutout;
mod segment;
mod gltf;
mod modelimport;
mod attach_text;
mod addons;
mod tiktok;
mod update;
mod usertools;
mod bridge;
mod code;
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager};
use std::fs;
use std::path::Path;

/// Une note du vault : chemin relatif (avec des « / ») et texte.
#[derive(Serialize)]
pub struct VaultFile {
    path: String,
    text: String,
}

const SKIP: [&str; 7] = [".obsidian", ".git", ".vaultimate", ".trash", "node_modules", ".claude", "target"];
const MAX_FILE: u64 = 2 * 1024 * 1024;
const MAX_TOTAL: usize = 400 * 1024 * 1024;

fn walk(root: &Path, dir: &Path, out: &mut Vec<VaultFile>, total: &mut usize) -> Result<(), String> {
    let entries = fs::read_dir(dir).map_err(|e| format!("{}: {}", dir.display(), e))?;
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_symlink() {
            continue;
        }
        if kind.is_dir() {
            if SKIP.contains(&name.as_str()) {
                continue;
            }
            walk(root, &path, out, total)?;
        } else if name.to_lowercase().ends_with(".md") {
            let Ok(meta) = entry.metadata() else { continue };
            if meta.len() > MAX_FILE || *total + meta.len() as usize > MAX_TOTAL {
                continue;
            }
            let Ok(text) = fs::read_to_string(&path) else { continue };
            *total += text.len();
            let rel = path
                .strip_prefix(root)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or(name);
            out.push(VaultFile { path: rel, text });
        }
    }
    Ok(())
}

/// Lecture seule : toutes les notes Markdown du dossier choisi.
#[tauri::command(async)]
fn read_vault(path: String) -> Result<Vec<VaultFile>, String> {
    let root = Path::new(&path);
    if !root.is_dir() {
        return Err(format!("« {} » n'est pas un dossier", path));
    }
    let mut out = Vec::new();
    let mut total = 0usize;
    walk(root, root, &mut out, &mut total)?;
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// Une session de l'agent : le fichier `.jsonl` écrit par le connecteur Vaultimate dans `.vaultimate/sessions`.
#[derive(Serialize)]
pub struct SessionFile {
    name: String,
    text: String,
    mtime: u64,
}

const SESSION_MAX: u64 = 3 * 1024 * 1024;

/// Lecture seule : les 6 sessions les plus récentes (fichiers `<id>.jsonl`, 3 Mo au plus). Vide s'il n'y en a pas.
#[tauri::command(async)]
fn read_sessions(path: String) -> Vec<SessionFile> {
    let dir = Path::new(&path).join(".vaultimate").join("sessions");
    let Ok(entries) = fs::read_dir(&dir) else { return Vec::new() };
    let mut found: Vec<SessionFile> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let ok = name.ends_with(".jsonl")
            && name.len() <= 24
            && name[..name.len() - 6].chars().all(|c| c.is_ascii_alphanumeric());
        if !ok {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() || meta.len() > SESSION_MAX {
            continue;
        }
        let mtime = meta
            .modified()
            .ok()
            .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let Ok(text) = fs::read_to_string(entry.path()) else { continue };
        found.push(SessionFile { name, text, mtime });
    }
    found.sort_by(|a, b| b.mtime.cmp(&a.mtime));
    found.truncate(6);
    found
}

/* ---------- écriture : seulement des notes .md existantes, jamais hors du vault ---------- */

const BOM: &str = "\u{feff}";

/// Chemin relatif sûr : « a/b.md », sans « .. », sans barre inverse, sans chemin absolu.
pub(crate) fn safe(root: &str, rel: &str) -> Result<std::path::PathBuf, String> {
    if rel.is_empty() || rel.contains('\\') || rel.starts_with('/') || rel.split('/').any(|s| s.is_empty() || s == "..") {
        return Err(format!("chemin refusé : {}", rel));
    }
    let base = Path::new(root).canonicalize().map_err(|e| e.to_string())?;
    let target = base.join(rel);
    // Le dossier parent doit exister et rester dans le vault (pas de lien symbolique qui en sorte).
    let parent = target.parent().ok_or("chemin sans dossier")?.canonicalize().map_err(|e| e.to_string())?;
    if !parent.starts_with(&base) {
        return Err(format!("hors du vault : {}", rel));
    }
    // Un lien symbolique posé sur le fichier lui-même ne doit pas non plus mener hors du vault.
    if let Ok(real) = target.canonicalize() { if !real.starts_with(&base) { return Err(format!("hors du vault : {}", rel)); } }
    Ok(target)
}

/// Texte d'une note sans le BOM ; None si elle n'existe pas.
#[tauri::command(async)]
fn fs_read(root: String, path: String) -> Result<Option<String>, String> {
    let p = safe(&root, &path)?;
    if !p.is_file() {
        return Ok(None);
    }
    let text = fs::read_to_string(&p).map_err(|e| e.to_string())?;
    Ok(Some(text.strip_prefix(BOM).unwrap_or(&text).to_string()))
}

/// Vrai si la note est de l'UTF-8 valide : on peut la réécrire sans perte.
#[tauri::command(async)]
fn fs_rewritable(root: String, path: String) -> Result<bool, String> {
    let p = safe(&root, &path)?;
    Ok(fs::read_to_string(&p).is_ok())
}

/// Remplace le contenu d'une note qui existe déjà (écriture atomique, BOM conservé). Refuse tout autre fichier qu'un .md.
#[tauri::command]
fn fs_write(root: String, path: String, text: String) -> Result<(), String> {
    if !path.to_lowercase().ends_with(".md") {
        return Err("seules les notes .md sont modifiables".into());
    }
    let p = safe(&root, &path)?;
    let old = fs::read_to_string(&p).map_err(|e| format!("{}: {}", path, e))?;
    let out = if old.starts_with(BOM) { format!("{}{}", BOM, text) } else { text };
    let tmp = p.with_extension("md.vh-tmp");
    fs::write(&tmp, out).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &p).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

/// Nouveau vault : pose une note de bienvenue dans un dossier qui n'a encore aucune note.
/// N'écrase jamais rien ; un dossier qui a déjà des notes est laissé tel quel.
#[tauri::command(async)]
fn vault_init(root: String) -> Result<bool, String> {
    let dir = std::path::Path::new(&root);
    if !dir.is_dir() {
        return Err("ce dossier n'existe pas".into());
    }
    let has_note = fs::read_dir(dir).map_err(|e| e.to_string())?.flatten().any(|e| {
        let p = e.path();
        p.is_dir() && !e.file_name().to_string_lossy().starts_with('.')
            || p.extension().is_some_and(|x| x.eq_ignore_ascii_case("md"))
    });
    if has_note {
        return Ok(false);
    }
    let note = "# Bienvenue\n\nCeci est ton nouveau vault : un dossier de notes qui reste sur ton ordinateur.\n\n## Une valeur avec sa preuve\n\nPrix de départ : 100 €\n\nÉcris une ligne « Nom : valeur » et Vaultimate la retient, avec la note et la ligne où elle est écrite.\n";
    let mut f = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dir.join("Bienvenue.md"))
        .map_err(|e| e.to_string())?;
    std::io::Write::write_all(&mut f, note.as_bytes()).map_err(|e| e.to_string())?;
    Ok(true)
}

/// La note d'une méthode : seule note que l'application peut créer, dans « Méthodes », et elle n'écrase
/// jamais une note qui n'est pas déjà celle d'une méthode.
#[tauri::command(async)]
fn method_note_write(root: String, path: String, text: String) -> Result<(), String> {
    let name = path.strip_prefix("Méthodes/").ok_or("chemin refusé")?;
    if !name.ends_with(".md") || name.contains('/') || name.starts_with('.') || !text.starts_with("---\nmethode: ") {
        return Err("note refusée".into());
    }
    let dir = Path::new(&root).join("Méthodes");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let p = safe(&root, &path)?;
    if p.exists() && !is_method_note(&fs::read_to_string(&p).map_err(|e| e.to_string())?) {
        return Err(format!("{path} existe déjà et n'est pas une méthode : rien n'est écrit."));
    }
    let tmp = p.with_extension("md.vh-tmp");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

/// L'en-tête de la note porte « methode: » : c'est la marque d'une note écrite par les Méthodes.
fn is_method_note(text: &str) -> bool {
    let mut lines = text.trim_start_matches(BOM).lines();
    lines.next() == Some("---") && lines.take_while(|l| *l != "---").any(|l| l.starts_with("methode: "))
}

#[cfg(test)]
mod method_note_tests {
    use super::*;

    #[test]
    fn la_note_d_une_methode_n_ecrase_pas_une_note_a_soi() {
        let dir = std::env::temp_dir().join(format!("vh-methode-{}", std::process::id()));
        fs::create_dir_all(dir.join("Méthodes")).unwrap();
        let root = dir.to_string_lossy().to_string();
        let write = |path: &str, text: &str| method_note_write(root.clone(), path.into(), text.into());
        let note = "---\nmethode: m1\n---\n# A\n";
        assert!(write("Méthodes/A.md", note).is_ok());
        assert!(write("Méthodes/A.md", note).is_ok());
        fs::write(dir.join("Méthodes/B.md"), "---\ntags: [a]\n---\nà moi\n").unwrap();
        assert!(write("Méthodes/B.md", note).is_err());
        assert!(write("Notes/A.md", note).is_err());
        assert!(write("Méthodes/../A.md", note).is_err());
        assert!(write("Méthodes/C.md", "sans marque").is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}

/// Journal des corrections : `.vaultimate/harness/journal/<id>.json` (id alphanumérique).
fn journal_dir(root: &str) -> std::path::PathBuf {
    Path::new(root).join(".vaultimate").join("harness").join("journal")
}

#[tauri::command]
fn journal_put(root: String, id: String, text: String) -> Result<(), String> {
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') || text.len() > 4 * 1024 * 1024 {
        return Err("identifiant de journal refusé".into());
    }
    let dir = journal_dir(&root);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(dir.join(format!("{}.json", id)), text).map_err(|e| e.to_string())
}

/// Les 50 derniers journaux de corrections.
#[tauri::command(async)]
fn journal_all(root: String) -> Vec<String> {
    let Ok(entries) = fs::read_dir(journal_dir(&root)) else { return Vec::new() };
    let mut found: Vec<(u64, String)> = Vec::new();
    for e in entries.flatten() {
        if !e.file_name().to_string_lossy().ends_with(".json") {
            continue;
        }
        let Ok(meta) = e.metadata() else { continue };
        if meta.len() > 4 * 1024 * 1024 {
            continue;
        }
        let m = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
        if let Ok(t) = fs::read_to_string(e.path()) {
            found.push((m, t));
        }
    }
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found.into_iter().take(50).map(|x| x.1).collect()
}

/// Sélecteur de dossier natif.
/// Enregistre le rapport de test (texte, sans contenu de note) à l'endroit choisi par l'utilisateur.
#[tauri::command]
async fn save_report(app: tauri::AppHandle, text: String) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    if text.len() > 1024 * 1024 { return Err("rapport trop gros".into()); }
    let name = "vaultimate-rapport.txt";
    let Some(p) = app.dialog().file().set_file_name(name).add_filter("Texte", &["txt"]).blocking_save_file() else { return Ok(None) };
    let path = p.into_path().map_err(|e| e.to_string())?;
    fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(Some(path.display().to_string()))
}
/// Choisit une vidéo et autorise sa lecture dans la fenêtre (protocole asset limité à CE fichier).
#[tauri::command]
async fn video_open(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let Some(p) = app.dialog().file().add_filter("Vidéo", &["mp4", "mov", "webm", "mkv", "m4v"]).blocking_pick_file() else { return Ok(None) };
    let path = p.into_path().map_err(|e| e.to_string())?;
    app.asset_protocol_scope().allow_file(&path).map_err(|e| e.to_string())?;
    Ok(Some(path.display().to_string()))
}
#[tauri::command]
async fn pick_vault(app: tauri::AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    app.dialog().file().blocking_pick_folder().map(|p| p.to_string())
}

/* ---------- Stockage de l'espace (tâches, messages) : .vaultimate/store/<nom> ---------- */
fn store_path(root: &str, name: &str) -> Result<std::path::PathBuf, String> {
    if name.is_empty() || name.len() > 40 || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_') || name.starts_with('.') {
        return Err("nom de stockage refusé".into());
    }
    let base = Path::new(root).canonicalize().map_err(|e| e.to_string())?;
    Ok(base.join(".vaultimate").join("store").join(name))
}
#[tauri::command(async)]
fn store_get(root: String, name: String) -> Result<Option<String>, String> {
    let p = store_path(&root, &name)?;
    if !p.is_file() { return Ok(None); }
    if p.metadata().map(|m| m.len()).unwrap_or(0) > 4 * 1024 * 1024 { return Err("fichier trop gros".into()); }
    fs::read_to_string(&p).map(Some).map_err(|e| e.to_string())
}
#[tauri::command]
fn store_put(root: String, name: String, text: String) -> Result<(), String> {
    if text.len() > 4 * 1024 * 1024 { return Err("contenu trop gros".into()); }
    let p = store_path(&root, &name)?;
    let dir = p.parent().ok_or("dossier")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{}.tmp", name));
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

/// Noms des fichiers du dossier de stockage qui commencent par `prefix` et finissent par `.json` (200 au plus, triés).
fn list_store(dir: &Path, prefix: &str) -> Vec<String> {
    let mut out: Vec<String> = fs::read_dir(dir).map(|rd| rd.flatten().filter(|e| e.path().is_file()).map(|e| e.file_name().to_string_lossy().to_string()).filter(|f| f.starts_with(prefix) && f.ends_with(".json")).collect()).unwrap_or_default();
    out.sort(); out.truncate(200); out
}
#[tauri::command(async)]
fn store_list(root: String, prefix: String) -> Result<Vec<String>, String> {
    let dir = store_path(&root, "x.json")?.parent().ok_or("dossier")?.to_path_buf();
    if prefix.is_empty() || prefix.len() > 40 || !prefix.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') { return Err("préfixe refusé".into()); }
    Ok(list_store(&dir, &prefix))
}
/// « Supprime » un fichier du stockage : il est mis de côté sous `<nom>.deleted` (jamais effacé), donc récupérable à la main.
fn set_aside(p: &Path) -> Result<(), String> {
    if !p.is_file() { return Ok(()); }
    let mut aside = p.as_os_str().to_owned(); aside.push(".deleted");
    let aside = std::path::PathBuf::from(aside);
    let _ = fs::remove_file(&aside);
    fs::rename(p, &aside).map_err(|e| e.to_string())
}
#[tauri::command]
fn store_remove(root: String, name: String) -> Result<(), String> { set_aside(&store_path(&root, &name)?) }

/* ---------- MCP ---------- */
struct Bridge { app: tauri::AppHandle, mcp: Arc<mcp::Mcp>, own: Arc<usertools::UserTools> }
impl mcp::Host for Bridge {
    fn call(&self, tool: &str, args: &Value, client: &str) -> Result<mcp::Reply, String> {
        let (app, tool, args, client) = (self.app.clone(), tool.to_string(), args.clone(), client.to_string());
        self.mcp.wait(move |id| { let _ = app.emit("mcp-call", json!({ "id": id, "tool": tool, "args": args, "client": client })); })
    }
    fn event(&self, name: &str, data: Value) { let _ = self.app.emit(name, data); }
    fn own_tools(&self) -> Vec<Value> { self.own.defs() }
    fn extra(&self, tool: &str) -> bool { self.mcp.extra.lock().map(|c| c.contains(tool)).unwrap_or(false) }
    fn closed(&self, tool: &str) -> bool { self.mcp.closed.lock().map(|c| c.contains(tool)).unwrap_or(true) }
    fn cli_connections(&self) -> Result<Value, String> {
        let mut list = models::public_list(&self.app)?;
        // Claude Code n'est pas une « connexion » enregistrée : s'il est installé, son compte est proposé tel quel.
        if !list.iter().any(|c| c["provider"] == "claude-code") && models::claude_bin().is_some() {
            list.push(json!({ "name": "claude", "kind": "account", "provider": "claude-code", "url": "", "model": "", "hasKey": false }));
        }
        Ok(Value::from(list))
    }
    fn cli_models(&self, name: &str) -> Result<Vec<String>, String> { models::models_for(&self.app, name) }
    fn cli_account(&self, body: Value) -> Result<Box<dyn std::io::Read + Send>, String> {
        use std::sync::atomic::Ordering;
        let port = self.mcp.port.load(Ordering::SeqCst);
        if port == 0 || !self.mcp.enabled.load(Ordering::SeqCst) { return Err("Le serveur MCP est coupé : allume-le d'abord.".into()); }
        // Le compte travaille sous son propre nom d'agent (ses droits), pas sous celui du CLI.
        let agent = body.get("agent").and_then(|v| v.as_str()).filter(|a| !a.is_empty()).or_else(|| body.get("account").and_then(|v| v.as_str())).unwrap_or("").to_string();
        if agent == cli::AGENT || mcp::agent_from_url(&format!("/mcp?agent={agent}")).as_deref() != Some(agent.as_str()) { return Err("nom d'agent refusé".into()); }
        let token = {
            let mut a = self.mcp.agents.lock().map_err(|_| "verrou".to_string())?;
            if a.len() >= 100 && !a.contains_key(&agent) { return Err("Trop d'agents nommés.".into()); }
            let t = a.entry(agent.clone()).or_insert_with(new_token).clone();
            save_agents(&self.app, &a);
            t
        };
        let dir = self.app.path().app_data_dir().map_err(|e| e.to_string())?.join("wake");
        chatproc::start(&dir, &format!("http://127.0.0.1:{port}/mcp?agent={agent}"), &token, &body)
    }
    fn cli_chat(&self, name: &str, body: Value) -> Result<Box<dyn std::io::Read + Send>, String> { models::chat_stream_for(&self.app, name, body) }
}

/// Le jeton de l'agent « cli » (créé au premier besoin, gardé d'un démarrage à l'autre) est publié pour le CLI.
fn publish_cli(app: &tauri::AppHandle, m: &Arc<mcp::Mcp>) {
    use std::sync::atomic::Ordering;
    let port = m.port.load(Ordering::SeqCst);
    if port == 0 { return; }
    let token = match m.agents.lock() {
        Ok(mut a) => { let t = a.entry(cli::AGENT.to_string()).or_insert_with(new_token).clone(); save_agents(app, &a); t }
        Err(_) => return,
    };
    let _ = cli::publish(port, &token);
}

struct McpState(Arc<mcp::Mcp>);

#[tauri::command]
fn mcp_info(st: tauri::State<McpState>) -> Value {
    use std::sync::atomic::Ordering;
    json!({ "enabled": st.0.enabled.load(Ordering::SeqCst), "port": st.0.port.load(Ordering::SeqCst), "token": st.0.token.lock().map(|t| t.clone()).unwrap_or_default() })
}
#[tauri::command]
/// `images` : au plus une image par réponse, au plus 6 Mo de base64 (au-delà elle est ignorée, le texte passe).
fn mcp_reply(st: tauri::State<McpState>, id: String, text: String, is_error: bool, images: Option<Vec<(String, String)>>) -> bool {
    let ok = |m: &str| matches!(m, "image/png" | "image/jpeg");
    let imgs: Vec<mcp::Img> = images.unwrap_or_default().into_iter().filter(|(m, d)| ok(m) && d.len() <= 6_000_000).take(1).collect();
    st.0.reply(&id, text, is_error, imgs)
}
/// La fenêtre dit quels outils sont fermés, faute de module installé (à l'ouverture, puis à chaque changement).
#[tauri::command]
fn mcp_closed(st: tauri::State<McpState>, tools: Vec<String>, extra: Vec<String>) {
    if let Ok(mut c) = st.0.closed.lock() { *c = tools.into_iter().collect(); }
    if let Ok(mut c) = st.0.extra.lock() { *c = extra.into_iter().collect(); }
}
#[tauri::command]
fn mcp_enable(st: tauri::State<McpState>, on: bool) { st.0.enabled.store(on, std::sync::atomic::Ordering::SeqCst); }
/// Un fichier qui porte un jeton : lisible par l'utilisateur seul (sous Windows, son dossier personnel s'en charge).
pub(crate) fn write_private(path: &std::path::Path, text: &str) -> std::io::Result<()> {
    let mut o = fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)]
    { use std::os::unix::fs::OpenOptionsExt; o.mode(0o600); }
    let mut f = o.open(path)?;
    // Un fichier d'une version précédente garde ses anciens droits : on les resserre.
    #[cfg(unix)]
    { use std::os::unix::fs::PermissionsExt; f.set_permissions(fs::Permissions::from_mode(0o600))?; }
    std::io::Write::write_all(&mut f, text.as_bytes())
}
fn new_token() -> String {
    let mut b = [0u8; 24];
    // Sans hasard du système, le jeton serait devinable : mieux vaut s'arrêter.
    getrandom::getrandom(&mut b).expect("générateur aléatoire du système indisponible");
    b.iter().map(|x| format!("{:02x}", x)).collect()
}
#[tauri::command]
fn mcp_rotate(app: tauri::AppHandle, st: tauri::State<McpState>) -> String {
    let t = new_token();
    if let Ok(mut g) = st.0.token.lock() { *g = t.clone(); }
    save_token(&app, &t);
    if let Ok(mut a) = st.0.agents.lock() { a.clear(); save_agents(&app, &a); }
    publish_cli(&app, &st.0);
    t
}
/// Jeton propre à un agent nommé (créé au premier besoin) : seul ce jeton permet de se présenter sous ce nom.
#[tauri::command]
fn mcp_agent_token(app: tauri::AppHandle, st: tauri::State<McpState>, agent: String) -> Result<String, String> {
    if mcp::agent_from_url(&format!("/mcp?agent={}", agent)).as_deref() != Some(agent.as_str()) { return Err("Nom d'agent invalide : lettres, chiffres, - et _ seulement (40 au plus).".into()); }
    let mut a = st.0.agents.lock().map_err(|_| "verrou".to_string())?;
    if a.len() >= 100 && !a.contains_key(&agent) { return Err("Trop d'agents nommés : oublies-en avec « NOUVEAU JETON ».".into()); }
    let t = a.entry(agent).or_insert_with(new_token).clone();
    save_agents(&app, &a);
    Ok(t)
}
/// Inscrit Vaultimate dans Claude Code, sans commande à copier ni jeton à manipuler.
#[tauri::command]
async fn mcp_connect_claude(app: tauri::AppHandle, st: tauri::State<'_, McpState>, agent: String) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    let port = st.0.port.load(Ordering::SeqCst);
    if port == 0 || !st.0.enabled.load(Ordering::SeqCst) { return Err("Le serveur MCP est coupé : allume-le d'abord.".into()); }
    let token = mcp_agent_token(app, st.clone(), agent.clone())?;
    let url = format!("http://127.0.0.1:{}/mcp?agent={}", port, agent);
    tauri::async_runtime::spawn_blocking(move || {
        connect::register(&url, &token)?;
        // Garde-fou : la règle « passer par Vaultimate » est posée avec la connexion.
        let _ = direct::guard(false);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
/// Inscrit Vaultimate dans Codex (compte ChatGPT), avec son propre jeton.
#[tauri::command]
async fn mcp_connect_codex(app: tauri::AppHandle, st: tauri::State<'_, McpState>, agent: String) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    let port = st.0.port.load(Ordering::SeqCst);
    if port == 0 || !st.0.enabled.load(Ordering::SeqCst) { return Err("Le serveur MCP est coupé : allume-le d'abord.".into()); }
    let token = mcp_agent_token(app, st.clone(), agent.clone())?;
    let url = format!("http://127.0.0.1:{}/mcp?agent={}", port, agent);
    tauri::async_runtime::spawn_blocking(move || {
        codex::connect(&url, &token)?;
        let _ = direct::guard(true);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
/// Réveille un Claude connecté par compte : lancé sur ce PC avec le jeton de son nom, limité en durée, arrêtable.
#[tauri::command]
async fn ai_wake(app: tauri::AppHandle, st: tauri::State<'_, McpState>, runs: tauri::State<'_, models::Runs>, run: String, agent: String, prompt: String, model: String, minutes: u32) -> Result<Value, String> {
    use std::sync::atomic::Ordering;
    let port = st.0.port.load(Ordering::SeqCst);
    if port == 0 || !st.0.enabled.load(Ordering::SeqCst) { return Err("Le serveur MCP est coupé : allume-le d'abord.".into()); }
    let token = mcp_agent_token(app.clone(), st.clone(), agent.clone())?;
    let url = format!("http://127.0.0.1:{}/mcp?agent={}", port, agent);
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("wake").join(if run.chars().all(|c| c.is_ascii_alphanumeric()) { &run } else { "x" });
    let limit = std::time::Duration::from_secs(60 * u64::from(minutes.clamp(1, 120)));
    let runs = runs.inner().clone();
    let stop = runs.start(&run)?;
    // La connexion dit quel programme lancer : Codex pour un compte ChatGPT, Claude Code sinon.
    let by_codex = models::provider_of(&app, &agent).as_deref() == Some("codex");
    let res = tauri::async_runtime::spawn_blocking(move || if by_codex { codex::run(&dir, &url, &token, &prompt, &model, limit, stop) } else { models::run_claude(&dir, &url, &token, &prompt, &model, limit, stop) }).await.map_err(|e| e.to_string());
    runs.end(&run);
    let _ = std::fs::remove_dir(app.path().app_data_dir().map_err(|e| e.to_string())?.join("wake").join(&run));
    res?
}
#[tauri::command]
fn ai_wake_stop(runs: tauri::State<models::Runs>, ids: Vec<String>) -> usize { runs.stop(&ids) }
/// Autotest de bout en bout du serveur MCP, avec deux faux agents « autotest-… » (leurs jetons sont retirés ensuite).
#[tauri::command]
async fn mcp_selftest(app: tauri::AppHandle, st: tauri::State<'_, McpState>) -> Result<Vec<Value>, String> {
    use std::sync::atomic::Ordering;
    let m = st.0.clone();
    if !m.enabled.load(Ordering::SeqCst) { return Err("Le serveur MCP est coupé : allume-le dans Connexions MCP.".into()); }
    let port = m.port.load(Ordering::SeqCst);
    if port == 0 { return Err("Le serveur MCP n'a pas démarré.".into()); }
    let master = m.token.lock().map(|t| t.clone()).unwrap_or_default();
    let m2 = m.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        let mint = |n: &str| -> Option<String> { let t = new_token(); m2.agents.lock().ok()?.insert(n.to_string(), t.clone()); Some(t) };
        mcp::selftest(port, &master, &mint)
    }).await.map_err(|e| e.to_string())?;
    if let Ok(mut a) = m.agents.lock() { a.retain(|k, _| !k.starts_with("autotest-")); save_agents(&app, &a); }
    Ok(res.into_iter().map(|(name, ok, detail)| json!({ "name": name, "ok": ok, "detail": detail })).collect())
}
fn agents_file(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("mcp-agents.json"))
}
fn save_agents(app: &tauri::AppHandle, a: &std::collections::HashMap<String, String>) {
    if let Some(f) = agents_file(app) { if let Some(d) = f.parent() { let _ = fs::create_dir_all(d); } let _ = write_private(&f, &serde_json::to_string(a).unwrap_or_default()); }
}
fn load_agents(app: &tauri::AppHandle) -> std::collections::HashMap<String, String> {
    agents_file(app).and_then(|f| fs::read_to_string(f).ok()).and_then(|t| serde_json::from_str::<std::collections::HashMap<String, String>>(&t).ok()).map(|m| m.into_iter().filter(|(_, v)| v.len() >= 32).collect()).unwrap_or_default()
}
fn token_file(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("mcp-token"))
}
fn save_token(app: &tauri::AppHandle, t: &str) {
    if let Some(f) = token_file(app) { if let Some(d) = f.parent() { let _ = fs::create_dir_all(d); } let _ = write_private(&f, t); }
}
fn load_token(app: &tauri::AppHandle) -> String {
    if let Some(t) = token_file(app).and_then(|f| fs::read_to_string(f).ok()) { let t = t.trim().to_string(); if t.len() >= 32 { return t; } }
    let t = new_token(); save_token(app, &t); t
}

/* ---------- Surveillance des espaces (un observateur par racine) ---------- */
struct Watch(Mutex<std::collections::HashMap<String, notify::RecommendedWatcher>>);

#[tauri::command(async)]
fn watch_vault(app: tauri::AppHandle, st: tauri::State<Watch>, path: Option<String>, on: Option<bool>) -> Result<(), String> {
    use notify::{RecursiveMode, Watcher};
    let mut g = st.0.lock().map_err(|_| "verrou".to_string())?;
    let Some(path) = path else { g.clear(); return Ok(()) };
    g.remove(&path);
    if on == Some(false) { return Ok(()) }
    let root = std::path::PathBuf::from(&path);
    let (tx, rx) = std::sync::mpsc::channel::<std::path::PathBuf>();
    let skip = ["node_modules", "target"];
    let r2 = root.clone();
    let mut w = notify::recommended_watcher(move |e: notify::Result<notify::Event>| {
        let Ok(e) = e else { return };
        for p in e.paths {
            let Ok(rel) = p.strip_prefix(&r2) else { continue };
            let hidden = rel.components().any(|c| { let n = c.as_os_str().to_string_lossy(); n.starts_with('.') || skip.contains(&n.as_ref()) });
            if hidden || p.extension().and_then(|x| x.to_str()) != Some("md") { continue; }
            let _ = tx.send(p.clone());
        }
    }).map_err(|e| e.to_string())?;
    w.watch(&root, RecursiveMode::Recursive).map_err(|e| e.to_string())?;
    let key = path.clone();
    std::thread::spawn(move || {
        // Regroupe les rafales (enregistrements, synchronisation) en un seul envoi.
        while let Ok(first) = rx.recv() {
            let mut set = std::collections::BTreeSet::new();
            set.insert(first);
            while let Ok(p) = rx.recv_timeout(std::time::Duration::from_millis(400)) { set.insert(p); }
            let rels: Vec<String> = set.iter().filter_map(|p| p.strip_prefix(&root).ok()).map(|p| p.to_string_lossy().replace('\\', "/")).collect();
            if app.emit("vault-changed", json!({ "root": key, "paths": rels })).is_err() { break; }
        }
    });
    g.insert(path, w);
    Ok(())
}

/// Inventaire d'un espace : nombre de fichiers par extension, sans rien lire. Dossiers cachés et dépendances ignorés.
#[tauri::command(async)]
fn inventory(path: String) -> Result<Vec<(String, u64)>, String> {
    let root = Path::new(&path);
    if !root.is_dir() { return Err("dossier introuvable".into()); }
    let mut counts: std::collections::BTreeMap<String, u64> = std::collections::BTreeMap::new();
    let mut stack = vec![root.to_path_buf()];
    let mut seen = 0u32;
    while let Some(dir) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() { continue; }
            if ft.is_dir() {
                if name.starts_with('.') || name == "node_modules" || name == "target" { continue; }
                stack.push(e.path());
            } else {
                seen += 1;
                if seen > 200_000 { break; }
                let ext = Path::new(&name).extension().and_then(|x| x.to_str()).map(|x| x.to_lowercase()).unwrap_or_else(|| "(sans)".to_string());
                *counts.entry(ext).or_insert(0) += 1;
            }
        }
    }
    let mut v: Vec<(String, u64)> = counts.into_iter().collect();
    v.sort_by(|a, b| b.1.cmp(&a.1));
    v.truncate(24);
    Ok(v)
}

/// Lancé avec `--mcp-stdio <agent>` : relaie l'entrée standard vers Vaultimate au lieu d'ouvrir la fenêtre.
pub fn bridge_if_asked() -> bool {
    let a: Vec<String> = std::env::args().collect();
    let Some(i) = a.iter().position(|x| x == bridge::FLAG) else { return false };
    let agent = a.get(i + 1).filter(|n| mcp::agent_from_url(&format!("/mcp?agent={n}")).as_deref() == Some(n.as_str())).cloned().unwrap_or_else(|| bridge::AGENT.into());
    bridge::run(&agent);
    true
}
/// Branche le chat de l'application Claude (celle du bureau), avec son propre jeton.
#[tauri::command]
async fn mcp_connect_chat(app: tauri::AppHandle, st: tauri::State<'_, McpState>) -> Result<(), String> {
    let token = mcp_agent_token(app, st.clone(), bridge::AGENT.into())?;
    tauri::async_runtime::spawn_blocking(move || bridge::connect(&token)).await.map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Une seule fenêtre par machine, en premier : un second lancement prendrait un autre port et couperait l'IA réglée sur 47821.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") { let _ = w.unminimize(); let _ = w.show(); let _ = w.set_focus(); }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Watch(Mutex::new(std::collections::HashMap::new())))
        .manage(models::Runs::default())
        .setup(|app| {
            let h = app.handle().clone();
            let m = mcp::Mcp::new(load_token(&h));
            if let Ok(mut a) = m.agents.lock() { *a = load_agents(&h); }
            app.manage(McpState(m.clone()));
            let own = usertools::open(&h)?;
            app.manage(own.clone());
            mcp::serve(m.clone(), Arc::new(Bridge { app: h.clone(), mcp: m.clone(), own }), 47821);
            publish_cli(&h, &m);
            engine::install(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![read_vault, mcp_connect_chat, mcp_closed, code::code_search, code::code_read, code::code_edit, code::code_diff, code::code_commit, code::code_test, code::code_test_get, code::code_test_set, usertools::own_state, usertools::own_allow_tool, usertools::own_allow_server, usertools::own_list_server, usertools::own_allow_mcp, usertools::own_run, usertools::own_create, usertools::own_sorters, usertools::own_create_sorter, usertools::own_draft, usertools::own_source, usertools::own_accept, usertools::own_drop, usertools::own_undo, usertools::own_key, derush::studio_derush_scan, quality::studio_quality_scan, sync::studio_sync, reframe::studio_reframe_scan, cutout::studio_cutout, studio::studio_seq_put, studio::studio_seq_put_bytes, studio::studio_seq_ready, studio::studio_seq_seal, studio::studio_seq_trim, studio::studio_stamp, studio::studio_seq_clear, studio::studio_model_read, attach::attach_list, attach::attach_save, attach::attach_read, attach_text::attach_text, hardware::hardware_scan, attach::attach_allow, attach::attach_open, attach::attach_to_studio, read_sessions, direct::direct_status, direct::direct_set, direct::memory_status, direct::memory_set, method_note_write, vault_init, pick_vault, video_open, save_report, fs_read, fs_rewritable, fs_write, journal_put, journal_all, mcp_info, mcp_reply, mcp_enable, mcp_rotate, mcp_agent_token, mcp_connect_claude, mcp_connect_codex, mcp_selftest, ai_wake, ai_wake_stop, models::ai_list, models::ai_save, models::ai_remove, models::ai_models, models::ai_chat, models::ai_prefs_get, models::ai_prefs_set, models::ai_work_get, models::ai_work_set, watch_vault, inventory, ext::github_clone, ext::mcp_config, studio::studio_tools, studio::studio_asset_read, modelimport::studio_model_import, studioinstall::studio_install, studio::studio_probe, studio::studio_analyse, studio::studio_board, studio::studio_receive, tempo::studio_tempo, motioncmp::studio_motion_compare, sfx::studio_sfx, ocr::studio_ocr, audio::studio_hear, tiktok::tiktok_status, tiktok::tiktok_configure, tiktok::tiktok_login, tiktok::tiktok_logout, tiktok::tiktok_creator, tiktok::tiktok_publish, tiktok::tiktok_publish_status, tiktok::tiktok_metrics, studio::export_folder_open, studio::studio_render, studio::studio_cancel, studio::studio_image, studio::studio_fonts, poster::poster_export, poster::poster_render, poster::diagram_export, dev::dev_branches, studiofs::studio_dir_get, studiofs::studio_check, studiofs::studio_check_report, studiofs::studio_journal_append, studiofs::studio_journal_read, studiofs::studio_init, studiofs::studio_files, studiofs::studio_media_path, rushes::studio_import, rushes::studio_import_paths, rushes::studio_rush_chunk, rushes::studio_rush_finish, rushes::studio_proxy, rushes::studio_rush_check, transcribe::studio_transcribe, voiceover::studio_voice_list, musique::studio_music, charclip::studio_voice_envelope, charclip::studio_clip_encode, cover::studio_cover_frame, cover::studio_cover_put, voiceover::studio_voice_say, studiofs::studio_reveal, studiofs::studio_consignes_get, studiofs::studio_consignes_set, studiofs::studio_consignes_open, addons::addon_list, addons::addon_propose, addons::addon_install, addons::addon_import_local, addons::addon_remove, addons::addon_run, worktree::wt_add, worktree::wt_list, worktree::wt_merge, worktree::wt_sync, worktree::wt_sync_all, worktree::wt_remove, dev::dev_tree, dev::dev_read, dev::dev_sources, dev::dev_git, dev::dev_git_sync, dev::dev_env, dev::dev_env_reveal, store_get, store_put, store_list, store_remove, store_conflicts, store_drop_conflict, engine::engine_get, engine::engine_set, update::update_check, update::update_install])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Vaultimate");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stockage_nom_et_aller_retour() {
        let d = std::env::temp_dir().join(format!("vh-store-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d); fs::create_dir_all(&d).unwrap();
        let root = d.to_string_lossy().to_string();
        for bad in ["", "../x", "a/b", ".hidden", "a b", "x\\y"] { assert!(store_path(&root, bad).is_err(), "{}", bad); }
        assert_eq!(store_get(root.clone(), "tasks.json".into()).unwrap(), None);
        store_put(root.clone(), "tasks.json".into(), "[1]".into()).unwrap();
        assert_eq!(store_get(root.clone(), "tasks.json".into()).unwrap(), Some("[1]".into()));
        assert!(d.join(".vaultimate/store/tasks.json").is_file());
        let _ = fs::remove_dir_all(&d);
    }
}

/* ---------- Dossier partagé (iCloud, Dropbox, Syncthing) : copies en conflit d'un fichier du store ---------- */
fn is_conflict_copy(base: &str, file: &str) -> bool {
    if file == base || file.contains('/') || file.contains('\\') { return false; }
    let (stem, ext) = match base.rfind('.') { Some(i) => (&base[..i], &base[i..]), None => (base, "") };
    if !file.starts_with(stem) || !file.ends_with(ext) || file.len() <= stem.len() + ext.len() { return false; }
    let mid = &file[stem.len()..file.len() - ext.len()];
    if mid.to_lowercase().contains("conflict") { return true; }
    let b = mid.as_bytes();
    (b.len() == 2 || b.len() == 3) && b[0] == b' ' && b[1..].iter().all(|c| c.is_ascii_digit())
}
/// Copies en conflit de `name` (nom, texte). Lecture seule, 20 copies et 4 Mo au plus.
#[tauri::command(async)]
fn store_conflicts(root: String, name: String) -> Result<Vec<(String, String)>, String> {
    let dir = store_path(&root, &name)?.parent().ok_or("dossier")?.to_path_buf();
    let mut out = Vec::new();
    let Ok(rd) = fs::read_dir(&dir) else { return Ok(out) };
    for e in rd.flatten() {
        let f = e.file_name().to_string_lossy().to_string();
        if !is_conflict_copy(&name, &f) || !e.path().is_file() { continue; }
        if e.metadata().map(|m| m.len()).unwrap_or(0) > 4 * 1024 * 1024 { continue; }
        if let Ok(t) = fs::read_to_string(e.path()) { out.push((f, t)); }
        if out.len() >= 20 { break; }
    }
    Ok(out)
}
/// Supprime une copie en conflit une fois fusionnée (refuse tout fichier qui n'en est pas une).
#[tauri::command]
fn store_drop_conflict(root: String, name: String, file: String) -> Result<(), String> {
    if !is_conflict_copy(&name, &file) { return Err("ce n'est pas une copie en conflit".into()); }
    let dir = store_path(&root, &name)?.parent().ok_or("dossier")?.to_path_buf();
    fs::remove_file(dir.join(&file)).map_err(|e| e.to_string())
}
#[cfg(test)]
mod store_tests {
    use super::*;
    #[test]
    fn liste_et_met_de_cote() {
        let d = std::env::temp_dir().join(format!("vh-store-{}", std::process::id())); let _ = fs::remove_dir_all(&d); fs::create_dir_all(&d).unwrap();
        for f in ["film-a.json", "film-b.json", "film-b.json.deleted", "films.json", "videos.json", "film-c.json.tmp"] { fs::write(d.join(f), "{}").unwrap(); }
        assert_eq!(list_store(&d, "film-"), vec!["film-a.json", "film-b.json"]);
        set_aside(&d.join("film-a.json")).unwrap();
        assert_eq!(list_store(&d, "film-"), vec!["film-b.json"]);
        assert!(d.join("film-a.json.deleted").is_file());
        fs::write(d.join("film-a.json"), "{\"nouveau\":1}").unwrap(); set_aside(&d.join("film-a.json")).unwrap(); // une mise de côté déjà présente n'empêche pas la suivante
        assert_eq!(fs::read_to_string(d.join("film-a.json.deleted")).unwrap(), "{\"nouveau\":1}");
        set_aside(&d.join("absent.json")).unwrap();
        let _ = fs::remove_dir_all(&d);
    }
}
#[cfg(test)]
mod conflits_tests {
    use super::is_conflict_copy as c;
    #[test]
    fn reconnait_les_copies_des_services_de_synchro() {
        assert!(c("tasks.json", "tasks (conflicted copy 2026-01-02).json"));
        assert!(c("tasks.json", "tasks (Jean's conflicted copy 2026-01-02).json"));
        assert!(c("tasks.json", "tasks.sync-conflict-20260102-101010-ABC.json"));
        assert!(c("messages.jsonl", "messages 2.jsonl"));
        assert!(!c("tasks.json", "tasks.json"));
        assert!(!c("tasks.json", "tasks-archive.json"));
        assert!(!c("tasks.json", "claims (conflicted copy).json"));
        assert!(!c("tasks.json", "../tasks (conflict).json"));
    }
}
