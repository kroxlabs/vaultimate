//! Le pont pour les programmes qui ne parlent qu'à un serveur lancé par eux (le chat de l'application Claude) :
//! `vaultimate-harness --mcp-stdio <agent>` relaie chaque ligne vers Vaultimate, et l'ouvre s'il est fermé.
//! Le jeton de l'agent arrive par la variable VAULTIMATE_TOKEN ; le port est lu dans `~/.vaultimate/cli.json`.
use serde_json::{json, Map, Value};
use std::fs;
use std::io::{BufRead, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const FLAG: &str = "--mcp-stdio";
pub const AGENT: &str = "claude-chat";

fn port() -> Option<u16> {
    let t = fs::read_to_string(crate::direct::home().ok()?.join(".vaultimate").join("cli.json")).ok()?;
    serde_json::from_str::<Value>(&t).ok()?["port"].as_u64().and_then(|p| u16::try_from(p).ok())
}
fn alive() -> Option<u16> { port().filter(|p| std::net::TcpStream::connect_timeout(&([127, 0, 0, 1], *p).into(), Duration::from_millis(400)).is_ok()) }
/// Vaultimate est-il là ? Sinon on l'ouvre, une fois, et on attend qu'il réponde.
fn reach(launch: &Mutex<bool>) -> Result<u16, String> {
    if let Some(p) = alive() { return Ok(p); }
    let mut done = launch.lock().map_err(|_| "verrou")?;
    if let Some(p) = alive() { return Ok(p); }
    if !*done {
        *done = true;
        let mut c = std::process::Command::new(std::env::current_exe().map_err(|e| e.to_string())?);
        c.arg("--hidden").env_remove("VAULTIMATE_TOKEN").stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        c.spawn().map_err(|e| e.to_string())?;
    }
    let end = Instant::now() + Duration::from_secs(20);
    while Instant::now() < end { std::thread::sleep(Duration::from_millis(300)); if let Some(p) = alive() { return Ok(p); } }
    *done = false;
    Err("Vaultimate is closed and could not be opened: ask the user to open the app.".into())
}
fn forward(http: &ureq::Agent, port: u16, agent: &str, token: &str, line: &str) -> Result<Option<String>, String> {
    let r = http.post(&format!("http://127.0.0.1:{port}/mcp?agent={agent}")).set("Content-Type", "application/json").set("Authorization", &format!("Bearer {token}")).send_string(line);
    match r {
        Ok(r) if r.status() == 202 => Ok(None),
        Ok(r) => { let mut s = String::new(); r.into_reader().take(32 * 1024 * 1024).read_to_string(&mut s).map_err(|e| e.to_string())?; Ok(Some(s.replace(['\n', '\r'], " "))) }
        Err(ureq::Error::Status(401, _)) => Err("Vaultimate refused this connection: the user must click \"Connecter le chat Claude\" again in Vaultimate.".into()),
        Err(ureq::Error::Status(c, _)) => Err(format!("Vaultimate answered HTTP {c}.")),
        Err(e) => Err(format!("Vaultimate does not answer ({}).", e.kind())),
    }
}
/// Relaie jusqu'à la fin de l'entrée. Les demandes avancent en parallèle : une longue attente n'en bloque pas une autre.
pub fn run(agent: &str) {
    let token = std::env::var("VAULTIMATE_TOKEN").unwrap_or_default();
    let (out, launch, http) = (Arc::new(Mutex::new(std::io::stdout())), Arc::new(Mutex::new(false)), ureq::AgentBuilder::new().redirects(0).timeout(Duration::from_secs(60)).build());
    let mut waiting = vec![];
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() { continue; }
        let (out, launch, http, agent, token) = (out.clone(), launch.clone(), http.clone(), agent.to_string(), token.clone());
        waiting.retain(|t: &std::thread::JoinHandle<()>| !t.is_finished());
        waiting.push(std::thread::spawn(move || {
            let id = serde_json::from_str::<Value>(&line).ok().and_then(|v| v.get("id").cloned());
            let answer = match reach(&launch).and_then(|p| forward(&http, p, &agent, &token, &line)) {
                Ok(a) => a,
                Err(e) => id.map(|id| json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": e } }).to_string()),
            };
            if let (Some(a), Ok(mut o)) = (answer, out.lock()) { let _ = writeln!(o, "{a}"); let _ = o.flush(); }
        }));
    }
    for t in waiting { let _ = t.join(); }
}

/* ---------- réglages de l'application Claude ---------- */

fn config() -> Result<PathBuf, String> {
    if let Some(a) = std::env::var_os("APPDATA").filter(|_| cfg!(windows)) { return Ok(PathBuf::from(a).join("Claude").join("claude_desktop_config.json")); }
    let home = crate::direct::home()?;
    Ok(if cfg!(target_os = "macos") { home.join("Library/Application Support/Claude") } else { home.join(".config/Claude") }.join("claude_desktop_config.json"))
}
fn put(file: &Path, exe: &str, token: &str) -> Result<(), String> {
    let raw = match fs::read_to_string(file) { Ok(t) => Some(t), Err(e) if e.kind() == std::io::ErrorKind::NotFound => None, Err(e) => return Err(format!("Réglages de Claude illisibles : {e}")) };
    let mut all: Map<String, Value> = match raw.as_deref().map(|t| t.trim_start_matches('\u{feff}').trim()) {
        None | Some("") => Map::new(),
        Some(t) => serde_json::from_str(t).map_err(|_| "Le fichier de réglages de Claude a une forme inattendue : rien n'a été modifié.".to_string())?,
    };
    let servers = all.entry("mcpServers").or_insert_with(|| json!({})).as_object_mut().ok_or("Le fichier de réglages de Claude a une forme inattendue : rien n'a été modifié.")?;
    servers.insert("vaultimate".into(), json!({ "command": exe, "args": [FLAG, AGENT], "env": { "VAULTIMATE_TOKEN": token } }));
    if let Some(d) = file.parent() { fs::create_dir_all(d).map_err(|e| e.to_string())?; }
    if let Some(r) = &raw { fs::write(file.with_file_name("claude_desktop_config.json.vaultimate-avant"), r).map_err(|e| e.to_string())?; }
    let tmp = file.with_extension("vaultimate-tmp");
    fs::write(&tmp, serde_json::to_string_pretty(&all).map_err(|e| e.to_string())? + "\n").map_err(|e| e.to_string())?;
    fs::rename(&tmp, file).map_err(|e| e.to_string())
}
pub fn connect(token: &str) -> Result<(), String> {
    let file = config()?;
    if !file.parent().map(Path::is_dir).unwrap_or(false) { return Err("L'application Claude est introuvable sur cet ordinateur. Installe-la, ouvre-la une fois, puis réessaie.".into()); }
    put(&file, &std::env::current_exe().map_err(|e| e.to_string())?.to_string_lossy(), token)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn les_autres_reglages_de_claude_restent() {
        let d = std::env::temp_dir().join(format!("vh-pont-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d); fs::create_dir_all(&d).unwrap();
        let f = d.join("claude_desktop_config.json");
        put(&f, "C:/v.exe", "t1").unwrap();
        fs::write(&f, r#"{"theme":"dark","mcpServers":{"autre":{"command":"x"}}}"#).unwrap();
        put(&f, "C:/v.exe", "t2").unwrap(); put(&f, "C:/v.exe", "t3").unwrap();
        let v: Value = serde_json::from_str(&fs::read_to_string(&f).unwrap()).unwrap();
        assert_eq!((v["theme"].as_str(), v["mcpServers"]["autre"]["command"].as_str(), v["mcpServers"]["vaultimate"]["env"]["VAULTIMATE_TOKEN"].as_str()), (Some("dark"), Some("x"), Some("t3")));
        fs::write(&f, "{ abîmé").unwrap(); assert!(put(&f, "x", "t").is_err()); assert_eq!(fs::read_to_string(&f).unwrap(), "{ abîmé");
        let _ = fs::remove_dir_all(&d);
    }
}
