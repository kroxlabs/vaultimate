//! Connexions aux IA que Vaultimate peut appeler ou réveiller.
//! Les clés sont chiffrées par Windows pour ce compte et ne repartent jamais vers la fenêtre :
//! c'est ce module qui les ajoute aux appels, et seulement vers l'adresse enregistrée avec elles.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Conn {
    /// Nom sous lequel l'IA apparaît partout (droits, journal, travaux).
    pub name: String,
    /// "api" (clé), "account" (Claude Code sur ce PC), "generator" (modèle qui fabrique des médias).
    pub kind: String,
    /// "anthropic", "openai" (et tout service compatible, dont Ollama), "claude-code", "generator".
    pub provider: String,
    #[serde(default)] pub url: String,
    #[serde(default)] pub model: String,
    #[serde(default)] pub key: String,
}

fn public(c: &Conn) -> Value {
    json!({ "name": c.name, "kind": c.kind, "provider": c.provider, "url": c.url, "model": c.model, "hasKey": !c.key.is_empty() })
}

pub fn load(file: &Path) -> Vec<Conn> {
    fs::read_to_string(file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}
fn store(file: &Path, l: &[Conn]) -> Result<(), String> {
    if let Some(d) = file.parent() { fs::create_dir_all(d).map_err(|e| e.to_string())?; }
    // Hors Windows, les clés ne sont pas chiffrées par le système : le fichier naît lisible par l'utilisateur seul.
    let tmp = file.with_extension("tmp");
    let _ = fs::remove_file(&tmp);
    let mut o = fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    { use std::os::unix::fs::OpenOptionsExt; o.mode(0o600); }
    let mut f = o.open(&tmp).map_err(|e| e.to_string())?;
    std::io::Write::write_all(&mut f, serde_json::to_string_pretty(l).map_err(|e| e.to_string())?.as_bytes()).map_err(|e| e.to_string())?;
    drop(f);
    fs::rename(&tmp, file).map_err(|e| e.to_string())
}

/// Adresse d'un service : https partout, http seulement pour un modèle qui tourne sur ce PC. Sans identifiants dans l'adresse.
pub fn clean_url(u: &str) -> Result<String, String> {
    let u = u.trim().trim_end_matches('/');
    let u = u.strip_suffix("/v1").unwrap_or(u);
    let (rest, secure) = match (u.strip_prefix("https://"), u.strip_prefix("http://")) {
        (Some(r), _) => (r, true),
        (_, Some(r)) => (r, false),
        _ => return Err("L'adresse doit commencer par https:// (ou http:// pour un modèle sur ce PC).".into()),
    };
    let host = rest.split('/').next().unwrap_or("");
    if host.is_empty() || host.contains('@') || u.len() > 300 || u.chars().any(|c| c.is_whitespace() || c.is_control() || c == '?' || c == '#') { return Err("Adresse invalide.".into()); }
    let name = host.rsplit_once(':').map(|(h, _)| h).unwrap_or(host);
    if !secure && name != "127.0.0.1" && name != "localhost" { return Err("Sans https, seule une adresse de ce PC est acceptée (127.0.0.1 ou localhost).".into()); }
    Ok(u.to_string())
}

/// Ajoute ou remplace une connexion. La clé n'est gardée d'un ancien réglage que si l'adresse et le service n'ont pas changé.
pub fn upsert(list: &mut Vec<Conn>, mut c: Conn, new_key: Option<String>) -> Result<(), String> {
    c.name = c.name.trim().to_string();
    if crate::mcp::agent_from_url(&format!("/mcp?agent={}", c.name)).as_deref() != Some(c.name.as_str()) { return Err("Nom invalide : lettres, chiffres, - et _ seulement (40 au plus).".into()); }
    match (c.kind.as_str(), c.provider.as_str()) {
        ("account", "claude-code") | ("account", "codex") => { c.url = String::new(); c.model = c.model.trim().to_string(); }
        ("api", "anthropic") | ("api", "openai") | ("generator", "generator") => { c.url = clean_url(&c.url)?; c.model = c.model.trim().to_string(); }
        _ => return Err("Type de connexion inconnu.".into()),
    }
    if c.model.len() > 100 || c.model.chars().any(|x| x.is_control() || x == '"') { return Err("Nom de modèle invalide.".into()); }
    let old = list.iter().position(|x| x.name.eq_ignore_ascii_case(&c.name));
    c.key = match new_key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty()) {
        Some(k) => { if k.len() > 500 || k.chars().any(|x| x.is_control() || x.is_whitespace()) { return Err("Clé invalide.".into()); } seal(&k)? }
        None => old.map(|i| &list[i]).filter(|o| o.url == c.url && o.provider == c.provider).map(|o| o.key.clone()).unwrap_or_default(),
    };
    if c.kind == "account" { c.key.clear(); }
    match old { Some(i) => list[i] = c, None => { if list.len() >= 30 { return Err("Trop de connexions.".into()); } list.push(c) } }
    Ok(())
}

#[cfg(windows)]
mod dpapi {
    #[repr(C)]
    struct Blob { len: u32, data: *mut u8 }
    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(i: *const Blob, d: *const u16, e: *const Blob, r: *mut u8, p: *mut u8, f: u32, o: *mut Blob) -> i32;
        fn CryptUnprotectData(i: *const Blob, d: *mut *mut u16, e: *const Blob, r: *mut u8, p: *mut u8, f: u32, o: *mut Blob) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" { fn LocalFree(p: *mut u8) -> *mut u8; }
    const NO_UI: u32 = 1;
    pub fn run(input: &[u8], protect: bool) -> Option<Vec<u8>> {
        let mut data = input.to_vec();
        let i = Blob { len: data.len() as u32, data: data.as_mut_ptr() };
        let mut o = Blob { len: 0, data: std::ptr::null_mut() };
        // Sûr : les deux blocs vivent pendant l'appel ; Windows alloue la sortie, qu'on copie puis libère.
        unsafe {
            let ok = if protect { CryptProtectData(&i, std::ptr::null(), std::ptr::null(), std::ptr::null_mut(), std::ptr::null_mut(), NO_UI, &mut o) }
                else { CryptUnprotectData(&i, std::ptr::null_mut(), std::ptr::null(), std::ptr::null_mut(), std::ptr::null_mut(), NO_UI, &mut o) };
            if ok == 0 || o.data.is_null() { return None; }
            let out = std::slice::from_raw_parts(o.data, o.len as usize).to_vec();
            LocalFree(o.data);
            Some(out)
        }
    }
}
#[cfg(windows)]
pub fn seal(key: &str) -> Result<String, String> {
    let b = dpapi::run(key.as_bytes(), true).ok_or_else(|| "Windows n'a pas pu chiffrer la clé.".to_string())?;
    Ok(b.iter().map(|x| format!("{:02x}", x)).collect())
}
#[cfg(windows)]
pub fn open(sealed: &str) -> Result<String, String> {
    let bytes: Option<Vec<u8>> = (0..sealed.len()).step_by(2).map(|i| sealed.get(i..i + 2).and_then(|h| u8::from_str_radix(h, 16).ok())).collect();
    bytes.and_then(|b| dpapi::run(&b, false)).and_then(|b| String::from_utf8(b).ok()).ok_or_else(|| "La clé enregistrée est illisible sur ce compte : saisis-la de nouveau.".to_string())
}
#[cfg(not(windows))]
pub fn seal(key: &str) -> Result<String, String> { Ok(format!("clair:{key}")) }
#[cfg(not(windows))]
pub fn open(sealed: &str) -> Result<String, String> { sealed.strip_prefix("clair:").map(str::to_string).ok_or_else(|| "La clé enregistrée est illisible sur cet ordinateur : saisis-la de nouveau.".to_string()) }

/* ---------- appels aux services ---------- */

fn agent() -> ureq::Agent {
    // Aucune redirection : la clé ne doit jamais suivre vers une autre adresse.
    ureq::AgentBuilder::new().redirects(0).timeout_connect(Duration::from_secs(15)).timeout(Duration::from_secs(600)).build()
}
fn with_key(mut r: ureq::Request, c: &Conn) -> Result<ureq::Request, String> {
    let key = if c.key.is_empty() { String::new() } else { open(&c.key)? };
    if c.provider == "anthropic" { r = r.set("anthropic-version", "2023-06-01"); if !key.is_empty() { r = r.set("x-api-key", &key); } }
    else if !key.is_empty() { r = r.set("authorization", &format!("Bearer {}", key)); }
    Ok(r)
}
/// Réponse ou raison courte, sans jamais répéter la clé (certains services la recopient dans leurs erreurs).
fn read(res: Result<ureq::Response, ureq::Error>, c: &Conn) -> Result<Value, String> {
    let secret = if c.key.is_empty() { String::new() } else { open(&c.key).unwrap_or_default() };
    let (code, body) = match res {
        Ok(r) => { let code = r.status(); let mut t = String::new(); r.into_reader().take(8 * 1024 * 1024).read_to_string(&mut t).map_err(|e| e.to_string())?; (code, t) }
        Err(ureq::Error::Status(code, r)) => (code, r.into_string().unwrap_or_default()),
        Err(e) => return Err(format!("Service injoignable : {}", crate::connect::clean(&e.to_string(), &secret))),
    };
    let v: Option<Value> = serde_json::from_str(&body).ok();
    if (200..300).contains(&code) { return v.ok_or_else(|| "Réponse illisible du service.".to_string()); }
    let why = v.as_ref().and_then(|v| v["error"]["message"].as_str().or_else(|| v["error"].as_str()).or_else(|| v["message"].as_str())).unwrap_or("").to_string();
    Err(crate::connect::clean(&format!("Refus du service (HTTP {}). {}", code, why), &secret))
}

/// Modèles proposés par le service : sert aussi à vérifier la clé, sans rien dépenser.
/// La racine des appels : « /v1 » partout, sauf l'adresse compatible de Google qui porte déjà sa version.
fn api_base(url: &str) -> String {
    if url.ends_with("/openai") { url.to_string() } else { format!("{url}/v1") }
}

pub fn models(c: &Conn) -> Result<Vec<String>, String> {
    let r = with_key(agent().get(&format!("{}/models?limit=100", api_base(&c.url))), c)?;
    let v = read(r.call(), c)?;
    Ok(v["data"].as_array().map(|a| a.iter().filter_map(|m| m["id"].as_str().map(str::to_string)).take(200).collect()).unwrap_or_default())
}

/// Modèles Anthropic dont un refus peut être repris par un autre modèle, côté service.
fn has_fallback(model: &str) -> bool {
    ["claude-opus-5", "claude-fable-5", "claude-sonnet-5-5"].iter().any(|p| model.starts_with(p))
}
/// Prépare un tour : la demande vers le service, avec la clé ajoutée ici et nulle part ailleurs.
fn prepare(c: &Conn, mut body: Value) -> Result<(ureq::Request, Value), String> {
    if c.kind != "api" { return Err("Cette connexion ne se pilote pas par clé.".into()); }
    if c.model.is_empty() { return Err("Choisis d'abord un modèle pour cette connexion.".into()); }
    if !body.is_object() { return Err("Demande invalide.".into()); }
    body["model"] = json!(c.model);
    let anthropic = c.provider == "anthropic";
    let official = anthropic && c.url == "https://api.anthropic.com";
    let mut r = with_key(agent().post(&format!("{}{}", api_base(&c.url), if anthropic { "/messages" } else { "/chat/completions" })), c)?;
    if official {
        body["cache_control"] = json!({ "type": "ephemeral" });
        if has_fallback(&c.model) { r = r.set("anthropic-beta", "server-side-fallback-2026-07-01"); body["fallbacks"] = json!("default"); }
    }
    Ok((r.set("content-type", "application/json"), body))
}
/// Un tour de conversation. La fenêtre fournit messages et outils ; le modèle et la clé viennent d'ici.
pub fn chat(c: &Conn, body: Value) -> Result<Value, String> {
    let (r, body) = prepare(c, body)?;
    read(r.send_string(&body.to_string()), c)
}
/// Le même tour, en flux : le corps du service (événements SSE) est rendu tel quel, à relayer au CLI.
pub fn chat_stream(c: &Conn, body: Value) -> Result<Box<dyn Read + Send>, String> {
    let (r, mut body) = prepare(c, body)?;
    body["stream"] = json!(true);
    if c.provider != "anthropic" { body["stream_options"] = json!({ "include_usage": true }); }
    match r.send_string(&body.to_string()) {
        Ok(resp) => Ok(Box::new(resp.into_reader())),
        Err(e) => Err(read(Err(e), c).err().unwrap_or_else(|| "Refus du service.".into())),
    }
}

/* ---------- réveil d'un Claude lancé sur ce PC ---------- */

/// Réveils en cours, pour pouvoir les arrêter.
#[derive(Default, Clone)]
pub struct Runs(pub Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>);
impl Runs {
    pub fn start(&self, id: &str) -> Result<Arc<AtomicBool>, String> {
        let mut m = self.0.lock().map_err(|_| "verrou".to_string())?;
        if m.len() >= 4 { return Err("Trop d'IA travaillent en même temps.".into()); }
        let flag = Arc::new(AtomicBool::new(false));
        m.insert(id.to_string(), flag.clone());
        Ok(flag)
    }
    pub fn end(&self, id: &str) { if let Ok(mut m) = self.0.lock() { m.remove(id); } }
    /// `ids` vide : tous.
    pub fn stop(&self, ids: &[String]) -> usize {
        self.0.lock().map(|m| m.iter().filter(|(k, _)| ids.is_empty() || ids.contains(k)).map(|(_, f)| f.store(true, Ordering::SeqCst)).count()).unwrap_or(0)
    }
}

/// Aucun outil intégré (ni fichiers ni terminal), aucun autre serveur, aucun réglage ni crochet de l'utilisateur :
/// l'IA réveillée n'agit qu'à travers les outils de Vaultimate, donc sous les droits de son nom.
pub fn claude_args(prompt: &str, config: &str, model: &str) -> Vec<String> {
    let mut a: Vec<String> = ["-p", prompt, "--mcp-config", config, "--strict-mcp-config", "--tools", "", "--allowedTools", "mcp__vaultimate", "--setting-sources", "", "--output-format", "json", "--no-session-persistence"]
        .iter().map(|s| s.to_string()).collect();
    if !model.is_empty() { a.push("--model".into()); a.push(model.into()); }
    a
}

pub fn claude_bin() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from);
    let mut v: Vec<PathBuf> = Vec::new();
    // L'exécutable d'abord : un script .cmd relit les arguments et ne garde pas un argument vide.
    if let Some(h) = &home { v.push(h.join(".local").join("bin").join(if cfg!(windows) { "claude.exe" } else { "claude" })); }
    v.push(PathBuf::from(if cfg!(windows) { "claude.exe" } else { "claude" }));
    if let Some(a) = std::env::var_os("APPDATA") { v.push(PathBuf::from(a).join("npm").join("node_modules").join("@anthropic-ai").join("claude-code").join("bin").join("claude.exe")); }
    v.into_iter().find(|b| { let mut c = Command::new(b); c.arg("--version").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()); quiet(&mut c); c.status().map(|s| s.success()).unwrap_or(false) })
}
pub fn quiet_cmd(c: &mut Command) { quiet(c); }
fn quiet(_c: &mut Command) {
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; _c.creation_flags(0x0800_0000); }
}

/// Lance Claude Code sur un travail et attend sa fin, l'arrêt demandé ou la durée maximale.
/// `dir` : dossier vide et privé ; la configuration qui porte le jeton y est écrite puis effacée.
pub fn run_claude(dir: &Path, url: &str, token: &str, prompt: &str, model: &str, limit: Duration, stop: Arc<AtomicBool>) -> Result<Value, String> {
    let bin = claude_bin().ok_or_else(|| "Claude Code est introuvable sur cet ordinateur.".to_string())?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let config = dir.join("wake-mcp.json");
    let conf = json!({ "mcpServers": { "vaultimate": { "type": "http", "url": url, "headers": { "Authorization": format!("Bearer {}", token) } } } });
    crate::write_private(&config, &conf.to_string()).map_err(|e| e.to_string())?;
    let mut c = Command::new(bin);
    c.args(claude_args(prompt, &config.to_string_lossy(), model)).current_dir(dir).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    // « Compte Claude » : l'abonnement, jamais une clé d'API qui traînerait dans l'environnement et serait facturée à part.
    for k in ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"] { c.env_remove(k); }
    quiet(&mut c);
    let spawned = c.spawn();
    let mut child = match spawned { Ok(x) => x, Err(e) => { let _ = fs::remove_file(&config); return Err(format!("Impossible de lancer Claude Code : {}", e)); } };
    let drain = |mut r: Box<dyn Read + Send>| std::thread::spawn(move || { let mut s = String::new(); let _ = r.read_to_string(&mut s); s });
    let out = child.stdout.take().map(|o| drain(Box::new(o)));
    let err = child.stderr.take().map(|o| drain(Box::new(o)));
    let start = Instant::now();
    let (status, stopped) = loop {
        match child.try_wait() {
            Ok(Some(s)) => break (Some(s), None),
            Ok(None) if stop.load(Ordering::SeqCst) => { let _ = child.kill(); let _ = child.wait(); break (None, Some("Arrêté par toi.")); }
            Ok(None) if start.elapsed() > limit => { let _ = child.kill(); let _ = child.wait(); break (None, Some("Durée maximale atteinte.")); }
            Ok(None) => std::thread::sleep(Duration::from_millis(300)),
            Err(_) => { let _ = child.kill(); break (None, Some("Suivi du programme impossible.")); }
        }
    };
    let _ = fs::remove_file(&config);
    if let Some(why) = stopped { return Err(why.into()); }
    let stdout = out.and_then(|t| t.join().ok()).unwrap_or_default();
    let stderr = err.and_then(|t| t.join().ok()).unwrap_or_default();
    let v: Value = serde_json::from_str(stdout.trim()).unwrap_or(Value::Null);
    let text: String = v["result"].as_str().unwrap_or("").chars().take(1500).collect();
    if status.map(|s| s.success()).unwrap_or(false) && !v["is_error"].as_bool().unwrap_or(false) {
        let tokens: u64 = ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"].iter().map(|k| v["usage"][*k].as_u64().unwrap_or(0)).sum();
        return Ok(json!({ "text": crate::connect::clean(&text, token), "tokens": tokens }));
    }
    let why = if text.is_empty() { format!("{}{}", stderr, if v.is_null() { stdout } else { String::new() }) } else { text };
    Err(format!("Claude Code s'est arrêté : {}", crate::connect::clean(&why, token)))
}

/* ---------- commandes de la fenêtre ---------- */

/// Le service d'une connexion enregistrée.
pub fn provider_of(app: &tauri::AppHandle, name: &str) -> Option<String> { find(app, name).ok().map(|c| c.provider) }

fn dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path().app_config_dir().map_err(|e| e.to_string())
}
fn file(app: &tauri::AppHandle) -> Result<PathBuf, String> { Ok(dir(app)?.join("ai-connections.json")) }
fn find(app: &tauri::AppHandle, name: &str) -> Result<Conn, String> {
    load(&file(app)?).into_iter().find(|c| c.name == name).ok_or_else(|| "Connexion inconnue.".to_string())
}

/// Les connexions sans leurs clés, pour le CLI.
pub fn public_list(app: &tauri::AppHandle) -> Result<Vec<Value>, String> { Ok(load(&file(app)?).iter().map(public).collect()) }
/// Un tour de chat en flux pour la connexion nommée.
pub fn chat_stream_for(app: &tauri::AppHandle, name: &str, body: Value) -> Result<Box<dyn Read + Send>, String> {
    let mut c = find(app, name)?;
    // Le modèle choisi dans le CLI vaut pour ce tour seulement : la connexion enregistrée dans l'application ne change pas.
    if let Some(m) = body.get("model").and_then(|v| v.as_str()).filter(|m| !m.is_empty() && crate::chatproc::valid_model(m)) { c.model = m.to_string(); }
    chat_stream(&c, body)
}
/// Les modèles que propose le service de la connexion nommée.
pub fn models_for(app: &tauri::AppHandle, name: &str) -> Result<Vec<String>, String> { models(&find(app, name)?) }

#[tauri::command]
pub fn ai_list(app: tauri::AppHandle) -> Result<Vec<Value>, String> { Ok(load(&file(&app)?).iter().map(public).collect()) }
#[tauri::command]
pub fn ai_save(app: tauri::AppHandle, name: String, kind: String, provider: String, url: String, model: String, key: Option<String>) -> Result<Vec<Value>, String> {
    let f = file(&app)?;
    let mut l = load(&f);
    upsert(&mut l, Conn { name, kind, provider, url, model, key: String::new() }, key)?;
    store(&f, &l)?;
    Ok(l.iter().map(public).collect())
}
#[tauri::command]
pub fn ai_remove(app: tauri::AppHandle, name: String) -> Result<Vec<Value>, String> {
    let f = file(&app)?;
    let mut l = load(&f);
    l.retain(|c| c.name != name);
    store(&f, &l)?;
    Ok(l.iter().map(public).collect())
}
#[tauri::command]
pub async fn ai_models(app: tauri::AppHandle, name: String) -> Result<Vec<String>, String> {
    let c = find(&app, &name)?;
    tauri::async_runtime::spawn_blocking(move || models(&c)).await.map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn ai_chat(app: tauri::AppHandle, name: String, body: Value) -> Result<Value, String> {
    let c = find(&app, &name)?;
    tauri::async_runtime::spawn_blocking(move || chat(&c, body)).await.map_err(|e| e.to_string())?
}
/// Règles de réveil, choix par capacité et journal : un texte que la fenêtre relit. Aucun outil donné aux IA n'y écrit.
#[tauri::command]
pub fn ai_prefs_get(app: tauri::AppHandle) -> Result<String, String> { Ok(fs::read_to_string(dir(&app)?.join("ai-prefs.json")).unwrap_or_default()) }
#[tauri::command]
pub fn ai_prefs_set(app: tauri::AppHandle, text: String) -> Result<(), String> {
    if text.len() > 512 * 1024 { return Err("Réglages trop gros.".into()); }
    let d = dir(&app)?;
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    fs::write(d.join("ai-prefs.json"), text).map_err(|e| e.to_string())
}
/// La file de travaux et les plans d'équipe : deux textes tenus par la fenêtre, écrits d'un bloc.
fn work_file(app: &tauri::AppHandle, name: &str) -> Result<PathBuf, String> {
    if !["jobs", "team", "memory"].contains(&name) { return Err("nom refusé".into()); }
    Ok(dir(app)?.join(format!("{name}.json")))
}
#[tauri::command]
pub fn ai_work_get(app: tauri::AppHandle, name: String) -> Result<String, String> {
    match fs::read_to_string(work_file(&app, &name)?) { Ok(t) => Ok(t), Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()), Err(e) => Err(e.to_string()) }
}
#[tauri::command]
pub fn ai_work_set(app: tauri::AppHandle, name: String, text: String) -> Result<(), String> {
    if text.len() > 16 * 1024 * 1024 { return Err("File de travaux trop grosse.".into()); }
    let f = work_file(&app, &name)?;
    if let Some(d) = f.parent() { fs::create_dir_all(d).map_err(|e| e.to_string())?; }
    let tmp = f.with_extension("tmp");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &f).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn(provider: &str, url: &str) -> Conn { Conn { name: "gpt".into(), kind: "api".into(), provider: provider.into(), url: url.into(), model: "m".into(), key: String::new() } }

    #[test]
    fn cles_hors_windows_dans_un_fichier_prive() {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let f = std::env::temp_dir().join(format!("vh-cle-{}.json", std::process::id()));
            let _ = fs::remove_file(&f);
            let mut l = vec![]; upsert(&mut l, conn("openai", "https://api.openai.com"), Some("sk-abc".into())).unwrap();
            store(&f, &l).unwrap(); store(&f, &l).unwrap();
            assert_eq!(fs::metadata(&f).unwrap().permissions().mode() & 0o777, 0o600);
            assert_eq!(open(&load(&f)[0].key).unwrap(), "sk-abc"); assert!(!public(&l[0]).to_string().contains("sk-abc"));
            let _ = fs::remove_file(&f);
        }
    }
    #[test]
    fn adresses() {
        assert_eq!(clean_url("https://api.openai.com/v1/").unwrap(), "https://api.openai.com");
        assert_eq!(clean_url("http://127.0.0.1:11434").unwrap(), "http://127.0.0.1:11434");
        for bad in ["http://api.openai.com", "ftp://x", "https://cle@hote.fr", "http://localhost.evil.fr", "http://127.0.0.1@evil.fr", "https://", "https://a.fr/?k=1"] { assert!(clean_url(bad).is_err(), "{bad}"); }
    }

    #[cfg(windows)]
    #[test]
    fn la_cle_est_chiffree_et_ne_suit_pas_une_nouvelle_adresse() {
        let mut l = Vec::new();
        upsert(&mut l, conn("openai", "https://api.openai.com"), Some("sk-secret-123".into())).unwrap();
        assert!(!l[0].key.is_empty() && !l[0].key.contains("secret"));
        assert_eq!(open(&l[0].key).unwrap(), "sk-secret-123");
        assert!(!public(&l[0]).to_string().contains(&l[0].key));
        upsert(&mut l, conn("openai", "https://api.openai.com"), None).unwrap();
        assert!(!l[0].key.is_empty(), "même adresse : la clé reste");
        upsert(&mut l, conn("openai", "https://ailleurs.example"), None).unwrap();
        assert!(l[0].key.is_empty(), "autre adresse : la clé est oubliée");
    }

    /// Faux service : rend les en-têtes reçus, ou une redirection.
    fn fake(reply: u16) -> (String, std::thread::JoinHandle<Vec<(String, String)>>) {
        let s = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let url = format!("http://127.0.0.1:{}", s.server_addr().to_ip().unwrap().port());
        let t = std::thread::spawn(move || {
            let r = s.recv().unwrap();
            let h = r.headers().iter().map(|h| (h.field.as_str().as_str().to_ascii_lowercase(), h.value.as_str().to_string())).collect();
            let mut res = tiny_http::Response::from_string(if reply == 200 { r#"{"ok":true}"# } else { r#"{"error":{"message":"non sk-secret-123"}}"# }).with_status_code(reply);
            if reply == 307 { res.add_header(tiny_http::Header::from_bytes(&b"Location"[..], &b"http://127.0.0.1:9/vol"[..]).unwrap()); }
            let _ = r.respond(res);
            h
        });
        (url, t)
    }

    #[cfg(windows)]
    #[test]
    fn la_cle_part_dans_le_bon_en_tete_et_jamais_dans_les_erreurs() {
        for (provider, header, value) in [("anthropic", "x-api-key", "sk-secret-123"), ("openai", "authorization", "Bearer sk-secret-123")] {
            let (url, seen) = fake(200);
            let mut c = conn(provider, &url); c.key = seal("sk-secret-123").unwrap();
            assert_eq!(chat(&c, json!({ "messages": [] })).unwrap()["ok"], true);
            assert!(seen.join().unwrap().iter().any(|(k, v)| k == header && v == value));
        }
        let (url, t) = fake(401);
        let mut c = conn("openai", &url); c.key = seal("sk-secret-123").unwrap();
        let e = chat(&c, json!({ "messages": [] })).unwrap_err();
        assert!(e.contains("401") && !e.contains("secret"), "{e}");
        t.join().unwrap();
        let (url, t) = fake(307);
        c.url = url;
        assert!(chat(&c, json!({ "messages": [] })).is_err(), "une redirection n'est pas suivie");
        t.join().unwrap();
    }

    #[test]
    fn claude_reveille_n_a_que_les_outils_de_vaultimate() {
        let a = claude_args("fais le travail j1", "c.json", "");
        let after = |k: &str| a.iter().position(|x| x == k).map(|i| a[i + 1].clone());
        assert_eq!(after("--tools").as_deref(), Some(""));
        assert_eq!(after("--allowedTools").as_deref(), Some("mcp__vaultimate"));
        assert_eq!(after("--setting-sources").as_deref(), Some(""));
        assert!(a.contains(&"--strict-mcp-config".to_string()) && !a.iter().any(|x| x.contains("bypass") || x.contains("skip-permissions")));
    }

    #[test]
    fn quatre_lancements_au_plus_et_arret_choisi() {
        let r = Runs::default();
        let f = r.start("w1").unwrap();
        assert_eq!(r.stop(&["autre".into()]), 0);
        assert_eq!(r.stop(&[]), 1);
        assert!(f.load(Ordering::SeqCst));
        let g = r.start("w2").unwrap(); r.start("w3").unwrap(); r.start("w4").unwrap();
        assert!(r.start("w5").is_err());
        assert_eq!(r.stop(&["w3".into()]), 1);
        assert!(!g.load(Ordering::SeqCst));
        r.end("w1");
        assert!(r.start("w5").is_ok());
    }

    /// Essai réel, à la demande : `VAULTIMATE_E2E_URL=... VAULTIMATE_E2E_TOKEN=... cargo test reveil_reel -- --ignored`.
    /// Il consomme un peu de l'abonnement Claude.
    #[test]
    #[ignore]
    fn reveil_reel() {
        let (Ok(url), Ok(token), Ok(prompt)) = (std::env::var("VAULTIMATE_E2E_URL"), std::env::var("VAULTIMATE_E2E_TOKEN"), std::env::var("VAULTIMATE_E2E_PROMPT")) else { panic!("variables manquantes") };
        let d = std::env::temp_dir().join("vaultimate-e2e-wake");
        let out = run_claude(&d, &url, &token, &prompt, "", Duration::from_secs(240), Arc::new(AtomicBool::new(false)));
        println!("{:?}", out);
        assert!(out.is_ok());
        assert!(!d.join("wake-mcp.json").exists(), "le jeton est effacé");
    }
}
