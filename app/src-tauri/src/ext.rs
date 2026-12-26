//! Dépôts GitHub clonés en local (pour l'IDE) et inventaire des serveurs MCP configurés (secrets jamais lus ni renvoyés).
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use tauri::Manager;

fn name_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 100 && !s.starts_with('.') && !s.starts_with('-') && !s.contains("..") && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
}
/// « owner/repo » ou « https://github.com/owner/repo(.git) » : rien d'autre n'est accepté.
pub fn parse_repo(input: &str) -> Result<(String, String), String> {
    let t = input.trim().trim_end_matches('/');
    let t = t.strip_prefix("https://github.com/").or_else(|| t.strip_prefix("http://github.com/")).or_else(|| t.strip_prefix("github.com/")).unwrap_or(t);
    let t = t.strip_suffix(".git").unwrap_or(t);
    let mut it = t.split('/');
    match (it.next(), it.next(), it.next()) {
        (Some(o), Some(r), None) if name_ok(o) && name_ok(r) => Ok((o.to_string(), r.to_string())),
        _ => Err("Dépôt invalide : écris « propriétaire/dépôt » ou l'adresse https://github.com/propriétaire/dépôt".into()),
    }
}
fn git(args: &[&str]) -> Result<(bool, String), String> {
    let mut c = Command::new("git");
    c.args(args).env("GIT_TERMINAL_PROMPT", "0").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
    let out = c.output().map_err(|_| "git introuvable sur cet ordinateur : installe Git pour ajouter un dépôt GitHub".to_string())?;
    Ok((out.status.success(), format!("{}{}", String::from_utf8_lossy(&out.stderr), String::from_utf8_lossy(&out.stdout))))
}
fn clone_or_pull(base: &Path, owner: &str, repo: &str) -> Result<String, String> {
    let dest = base.join(format!("{owner}__{repo}"));
    let d = dest.to_string_lossy().to_string();
    if dest.join(".git").exists() {
        let _ = git(&["-C", &d, "pull", "--ff-only", "--no-rebase"]); // meilleur effort : un échec laisse la copie telle quelle
        return Ok(d);
    }
    std::fs::create_dir_all(base).map_err(|e| e.to_string())?;
    let url = format!("https://github.com/{owner}/{repo}.git");
    let (ok, msg) = git(&["clone", "--depth", "50", "--no-tags", &url, &d])?;
    if ok { Ok(d) } else { Err(format!("Clonage impossible : {}", msg.lines().find(|l| !l.trim().is_empty()).unwrap_or("erreur inconnue").chars().take(200).collect::<String>())) }
}
/// Clone (ou met à jour) un dépôt GitHub dans le dossier de données de l'application. Les dépôts privés passent par les identifiants Git déjà configurés sur l'ordinateur.
#[tauri::command]
pub async fn github_clone(app: tauri::AppHandle, url: String) -> Result<String, String> {
    let (o, r) = parse_repo(&url)?;
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?.join("repos");
    tauri::async_runtime::spawn_blocking(move || clone_or_pull(&base, &o, &r)).await.map_err(|e| e.to_string())?
}

#[derive(Serialize, Debug, PartialEq)]
pub struct McpServer { pub source: String, pub name: String, pub kind: String, pub target: String }
/// Hôte seul d'une adresse (ni chemin, ni paramètres, ni identifiants).
fn host_of(url: &str) -> String {
    let t = url.split("://").nth(1).unwrap_or(url);
    let t = t.split(['/', '?', '#']).next().unwrap_or("");
    t.rsplit('@').next().unwrap_or("").chars().take(120).collect()
}
fn base_name(cmd: &str) -> String { cmd.rsplit(['/', '\\']).next().unwrap_or(cmd).chars().take(60).collect() }
fn servers_in(v: &Value, source: &str, out: &mut Vec<McpServer>) {
    if let Some(m) = v.get("mcpServers").and_then(|x| x.as_object()) {
        for (name, s) in m.iter().take(60) {
            let (kind, target) = if let Some(u) = s.get("url").and_then(|x| x.as_str()) { (s.get("type").and_then(|x| x.as_str()).unwrap_or("http").to_string(), host_of(u)) }
                else { ("stdio".to_string(), s.get("command").and_then(|x| x.as_str()).map(base_name).unwrap_or_default()) };
            let e = McpServer { source: source.to_string(), name: name.chars().take(60).collect(), kind: kind.chars().take(12).collect(), target };
            if !out.contains(&e) { out.push(e); }
        }
    }
}
fn read_json(p: &Path) -> Option<Value> {
    let meta = std::fs::metadata(p).ok()?;
    if meta.len() > 8_000_000 { return None; }
    serde_json::from_str(&std::fs::read_to_string(p).ok()?).ok()
}
pub fn collect(roots: &[PathBuf], home: Option<PathBuf>, appdata: Option<PathBuf>) -> Vec<McpServer> {
    let mut out = Vec::new();
    for r in roots {
        if let Some(v) = read_json(&r.join(".mcp.json")) { servers_in(&v, "projet (.mcp.json)", &mut out); }
    }
    if let Some(h) = home {
        if let Some(v) = read_json(&h.join(".claude.json")) {
            servers_in(&v, "Claude Code (utilisateur)", &mut out);
            if let Some(p) = v.get("projects").and_then(|x| x.as_object()) { for (_, pv) in p.iter().take(100) { servers_in(pv, "Claude Code (projet)", &mut out); } }
        }
        if let Some(v) = read_json(&h.join(".config").join("Claude").join("claude_desktop_config.json")) { servers_in(&v, "Claude Desktop", &mut out); }
    }
    if let Some(a) = appdata { if let Some(v) = read_json(&a.join("Claude").join("claude_desktop_config.json")) { servers_in(&v, "Claude Desktop", &mut out); } }
    out.truncate(200); out
}
/// Serveurs MCP déclarés dans les configurations connues : nom, type, hôte ou programme. Jamais d'arguments, d'en-têtes, de jetons ni de variables.
#[tauri::command(async)]
pub fn mcp_config(roots: Vec<String>) -> Vec<McpServer> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from);
    let appdata = std::env::var_os("APPDATA").map(PathBuf::from);
    collect(&roots.iter().map(PathBuf::from).filter(|p| p.is_dir()).collect::<Vec<_>>(), home, appdata)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn depots_acceptes_et_refuses() {
        assert_eq!(parse_repo("kroxlabs/vaultimate").unwrap(), ("kroxlabs".into(), "vaultimate".into()));
        assert_eq!(parse_repo(" https://github.com/a/b.git/ ").unwrap(), ("a".into(), "b".into()));
        for bad in ["", "a", "a/b/c", "../x", "a/..", "https://evil.com/a/b", "a/b;rm -rf", "-u/x", "a/.git", "https://user:pw@github.com/a/b"] { assert!(parse_repo(bad).is_err(), "{bad}"); }
    }
    #[test]
    fn config_mcp_sans_secrets() {
        let dir = std::env::temp_dir().join(format!("vh-mcp-{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(".mcp.json"), r#"{"mcpServers":{"cloudflare":{"type":"http","url":"https://user:pw@mcp.cloudflare.com/sse?token=SECRET","headers":{"Authorization":"Bearer SECRET"}},"collab":{"command":"C:\\Tools\\npx.cmd","args":["-y","pkg","--key=SECRET"],"env":{"K":"SECRET"}}}}"#).unwrap();
        let list = collect(&[dir.clone()], None, None);
        assert_eq!(list.len(), 2);
        assert!(list.iter().any(|s| s.name == "cloudflare" && s.target == "mcp.cloudflare.com" && s.kind == "http"));
        assert!(list.iter().any(|s| s.name == "collab" && s.target == "npx.cmd" && s.kind == "stdio"));
        assert!(!serde_json::to_string(&list).unwrap().contains("SECRET"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
