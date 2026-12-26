//! ChatGPT, par Codex : branche Vaultimate dans les réglages de Codex, suit son travail, et le lance
//! pour un travail confié par une autre IA. Tout passe par l'abonnement de la personne, sans clé d'API.

use serde_json::{json, Value};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

const SECTION: &str = "mcp_servers.vaultimate";
const MARK: &str = "--vaultimate-direct";
/// Les étapes que Codex sait signaler.
const EVENTS: [&str; 8] = ["SessionStart", "PreToolUse", "PostToolUse", "PermissionRequest", "SubagentStart", "SubagentStop", "PreCompact", "Stop"];
/// Au réveil, ni terminal, ni navigateur, ni ordinateur : Codex n'agit qu'à travers les outils de Vaultimate.
const OFF: [&str; 8] = ["shell_tool", "browser_use", "computer_use", "apps", "plugins", "multi_agent", "image_generation", "in_app_browser"];

fn quiet(_c: &mut Command) {
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; _c.creation_flags(0x0800_0000); }
}

fn home() -> Result<PathBuf, String> {
    std::env::var_os("CODEX_HOME").map(PathBuf::from)
        .or_else(|| std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(|h| PathBuf::from(h).join(".codex")))
        .ok_or_else(|| "Dossier personnel introuvable.".to_string())
}

/// Le programme de Codex : celui du système, sinon celui livré avec l'application Codex.
pub fn bin() -> Option<PathBuf> {
    let works = |b: &Path| { let mut c = Command::new(b); c.arg("--version").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()); quiet(&mut c); c.status().map(|s| s.success()).unwrap_or(false) };
    let plain = PathBuf::from(if cfg!(windows) { "codex.exe" } else { "codex" });
    if works(&plain) { return Some(plain); }
    if !cfg!(windows) { return None; }
    let mut c = Command::new("powershell");
    c.args(["-NoProfile", "-Command", "(Get-AppxPackage OpenAI.Codex | Select-Object -First 1).InstallLocation"]);
    quiet(&mut c);
    let dir = String::from_utf8_lossy(&c.output().ok()?.stdout).trim().to_string();
    if dir.is_empty() { return None; }
    Some(PathBuf::from(dir).join("app").join("resources").join("codex.exe")).filter(|b| works(b))
}

/// Les réglages de Codex avec Vaultimate inscrit : sa section est remplacée, le reste ne bouge pas.
pub fn with_vaultimate(config: &str, url: &str, token: &str) -> String {
    let mut kept: Vec<&str> = Vec::new();
    let mut ours = false;
    for line in config.lines() {
        let head = line.trim();
        if head.starts_with('[') {
            let name = head.trim_start_matches('[').split(']').next().unwrap_or("").trim();
            ours = name == SECTION || name.starts_with(&format!("{SECTION}."));
        }
        if !ours { kept.push(line); }
    }
    while kept.last().is_some_and(|l| l.trim().is_empty()) { kept.pop(); }
    let mut out = kept.join("\n");
    if !out.is_empty() { out.push_str("\n\n"); }
    out.push_str(&format!("[{SECTION}]\nurl = {}\nhttp_headers = {{ Authorization = {} }}\n", json!(url), json!(format!("Bearer {token}"))));
    out
}

/// Ajoute nos étapes au fichier des crochets de Codex, sans toucher à ceux des autres.
pub fn with_hooks(current: &str, script: &str) -> Result<String, String> {
    let bad = "Le fichier « hooks.json » de Codex a une forme inattendue : rien n'a été modifié.";
    let mut root: Value = if current.trim().is_empty() { json!({}) } else { serde_json::from_str(current.trim_start_matches('\u{feff}')).map_err(|_| bad)? };
    let hooks = root.as_object_mut().ok_or(bad)?.entry("hooks").or_insert_with(|| json!({})).as_object_mut().ok_or(bad)?;
    let command = format!("node \"{script}\" {MARK} codex");
    for event in EVENTS {
        let list = hooks.entry(event).or_insert_with(|| json!([])).as_array_mut().ok_or(bad)?;
        let there = list.iter().any(|g| g["hooks"].as_array().is_some_and(|h| h.iter().any(|x| x["command"] == command.as_str())));
        if !there { list.push(json!({ "hooks": [{ "type": "command", "command": command, "async": true, "timeout": 5 }] })); }
    }
    serde_json::to_string_pretty(&root).map(|t| format!("{t}\n")).map_err(|_| bad.to_string())
}

fn replace(path: &Path, text: &str) -> Result<(), String> {
    let fail = |e: std::io::Error| format!("Écriture impossible : {e}");
    if let Some(dir) = path.parent() { fs::create_dir_all(dir).map_err(fail)?; }
    if let Ok(before) = fs::read(path) {
        if before == text.as_bytes() { return Ok(()); }
        // Une copie de la version d'avant, au cas où.
        fs::write(path.with_extension("vaultimate-avant"), before).map_err(fail)?;
    }
    let temp = path.with_extension("vaultimate-tmp");
    fs::write(&temp, text).map_err(fail)?;
    fs::rename(&temp, path).map_err(fail)
}

fn read(path: &Path) -> Result<String, String> {
    if !path.exists() { return Ok(String::new()); }
    fs::read_to_string(path).map_err(|_| "Les réglages de Codex sont illisibles : rien n'a été modifié.".to_string())
}

/// Inscrit Vaultimate dans Codex et pose le suivi « En direct ».
pub fn connect(url: &str, token: &str) -> Result<(), String> {
    if bin().is_none() { return Err("Codex est introuvable sur cet ordinateur. Installe l'application Codex, puis réessaie.".into()); }
    let dir = home()?;
    let config = dir.join("config.toml");
    let hooks = dir.join("hooks.json");
    let script = crate::direct::write_script()?;
    let next_hooks = with_hooks(&read(&hooks)?, &script)?;
    replace(&config, &with_vaultimate(&read(&config)?, url, token))?;
    replace(&hooks, &next_hooks)
}

/// Les arguments d'un réveil. Le jeton passe par l'environnement, jamais sur la ligne de commande.
pub fn exec_args(prompt: &str, url: &str, model: &str) -> Vec<String> {
    let mut a: Vec<String> = ["exec", "--json", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only", "--ignore-user-config", "--ignore-rules"].iter().map(|s| s.to_string()).collect();
    for f in OFF { a.push("--disable".into()); a.push(f.into()); }
    for kv in [format!("{SECTION}.url={}", json!(url)), format!("{SECTION}.bearer_token_env_var=\"VAULTIMATE_TOKEN\""), format!("{SECTION}.default_tools_approval_mode=\"approve\""), "web_search=\"disabled\"".to_string()] {
        a.push("-c".into()); a.push(kv);
    }
    if !model.is_empty() { a.push("--model".into()); a.push(model.into()); }
    a.push(prompt.into());
    a
}

/// Lit la sortie de « codex exec --json » : dernier message, jetons, et la raison d'un échec.
pub fn parse_events(out: &str) -> (String, u64, Option<String>) {
    let (mut text, mut tokens, mut failed) = (String::new(), 0u64, None);
    for v in out.lines().filter_map(|l| serde_json::from_str::<Value>(l.trim()).ok()) {
        match v["type"].as_str().unwrap_or("") {
            "item.completed" if v["item"]["type"] == "agent_message" => text = v["item"]["text"].as_str().unwrap_or("").chars().take(1500).collect(),
            "turn.completed" => tokens += ["input_tokens", "output_tokens"].iter().map(|k| v["usage"][*k].as_u64().unwrap_or(0)).sum::<u64>(),
            "turn.failed" => failed = Some(v["error"]["message"].as_str().unwrap_or("échec").chars().take(400).collect()),
            "error" => failed = Some(v["message"].as_str().unwrap_or("échec").chars().take(400).collect()),
            _ => {}
        }
    }
    (text, tokens, failed)
}

/// Lance Codex sur un travail et attend sa fin, l'arrêt demandé ou la durée maximale.
pub fn run(dir: &Path, url: &str, token: &str, prompt: &str, model: &str, limit: Duration, stop: Arc<AtomicBool>) -> Result<Value, String> {
    let bin = bin().ok_or_else(|| "Codex est introuvable sur cet ordinateur.".to_string())?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut c = Command::new(bin);
    c.args(exec_args(prompt, url, model)).current_dir(dir).env("VAULTIMATE_TOKEN", token).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    // « Compte ChatGPT » : l'abonnement, jamais une clé d'API qui traînerait dans l'environnement et serait facturée à part.
    for k in ["OPENAI_API_KEY", "CODEX_API_KEY"] { c.env_remove(k); }
    quiet(&mut c);
    let mut child = c.spawn().map_err(|e| format!("Impossible de lancer Codex : {e}"))?;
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
    if let Some(why) = stopped { return Err(why.into()); }
    let stdout = out.and_then(|t| t.join().ok()).unwrap_or_default();
    let stderr = err.and_then(|t| t.join().ok()).unwrap_or_default();
    let (text, tokens, failed) = parse_events(&stdout);
    if failed.is_none() && status.map(|s| s.success()).unwrap_or(false) {
        return Ok(json!({ "text": crate::connect::clean(&text, token), "tokens": tokens }));
    }
    let why = failed.unwrap_or_else(|| stderr.chars().take(400).collect());
    Err(format!("Codex s'est arrêté : {}. S'il n'est pas connecté, ouvre Codex et connecte ton compte ChatGPT.", crate::connect::clean(&why, token)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inscrire_remplace_seulement_notre_section() {
        let before = "model = \"x\"\n\n[mcp_servers.vaultimate]\nurl = \"vieux\"\n\n[mcp_servers.vaultimate.env]\nA = \"1\"\n\n[windows]\nsandbox = \"s\"\n";
        let once = with_vaultimate(before, "http://127.0.0.1:1/mcp?agent=codex", "jeton");
        assert!(once.contains("model = \"x\"") && once.contains("[windows]\nsandbox = \"s\"") && !once.contains("vieux") && !once.contains("vaultimate.env"));
        assert_eq!(once.matches("[mcp_servers.vaultimate]").count(), 1);
        assert_eq!(once, with_vaultimate(&once, "http://127.0.0.1:1/mcp?agent=codex", "jeton"));
    }

    #[test]
    fn les_crochets_des_autres_restent() {
        let mine = with_hooks("{\"hooks\":{\"Stop\":[{\"hooks\":[{\"type\":\"command\",\"command\":\"garde\"}]}]}}", "C:/x/connector.mjs").unwrap();
        assert!(mine.contains("garde") && mine.contains("--vaultimate-direct codex"));
        assert_eq!(mine, with_hooks(&mine, "C:/x/connector.mjs").unwrap());
        assert!(with_hooks("pas du json", "s").is_err());
    }

    #[test]
    fn reveil_sans_outil_de_l_ordinateur_et_sans_jeton_visible() {
        let a = exec_args("fais", "http://127.0.0.1:1/mcp?agent=codex", "gpt-5.5");
        assert!(a.windows(2).any(|w| w == ["--disable", "shell_tool"]) && a.windows(2).any(|w| w == ["--sandbox", "read-only"]));
        assert_eq!(a.last().unwrap(), "fais");
        assert!(!a.iter().any(|x| x.contains("Bearer")));
        let out = "{\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"Fini.\"}}\n{\"type\":\"turn.completed\",\"usage\":{\"input_tokens\":10,\"output_tokens\":2}}\n";
        assert_eq!(parse_events(out), ("Fini.".to_string(), 12, None));
        assert_eq!(parse_events("{\"type\":\"turn.failed\",\"error\":{\"message\":\"non connecté\"}}").2.as_deref(), Some("non connecté"));
    }
}
