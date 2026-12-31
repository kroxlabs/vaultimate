//! Plugin Dev : arbre de fichiers, état git, variables d'environnement. Lecture seule.
//! Règle d'or : une valeur d'environnement ne quitte jamais l'écran. Aucune commande ne la renvoie sans geste explicite,
//! et rien de ce module n'est branché au serveur MCP.
use serde::Serialize;
use std::fs;
use std::path::Path;
use std::process::{Command, Stdio};

const SKIP: [&str; 10] = [".vaultimate", ".git", "node_modules", "target", "dist", "build", ".next", ".venv", "__pycache__", ".gradle"];
const MAX_ENTRIES: usize = 30_000;
const MAX_PREVIEW: u64 = 200 * 1024;
const MAX_SOURCE: u64 = 2 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
pub struct Entry { p: String, d: bool, s: u64 }
#[derive(Serialize)]
pub struct Tree { entries: Vec<Entry>, truncated: bool }

/// Fichiers à ne jamais montrer en aperçu : secrets, clés, identifiants.
pub fn is_secret_name(name: &str) -> bool {
    let n = name.to_lowercase();
    if n.starts_with(".env") { return !(n.ends_with(".example") || n.ends_with(".sample") || n.ends_with(".template")); }
    n.ends_with(".pem") || n.ends_with(".key") || n.ends_with(".p12") || n.ends_with(".pfx") || n.ends_with(".keystore") || n.ends_with(".jks")
        || ["id_rsa", "id_ed25519", "id_ecdsa", "credentials", "credentials.json", ".npmrc", ".netrc", ".pypirc"].contains(&n.as_str())
}

#[tauri::command(async)]
pub fn dev_tree(path: String) -> Result<Tree, String> {
    let root = Path::new(&path);
    if !root.is_dir() { return Err("dossier introuvable".into()); }
    let mut entries = Vec::new();
    let mut stack = vec![(root.to_path_buf(), String::new())];
    let mut truncated = false;
    'outer: while let Some((dir, rel)) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() { continue; }
            let rp = if rel.is_empty() { name.clone() } else { format!("{}/{}", rel, name) };
            if ft.is_dir() {
                if SKIP.contains(&name.as_str()) { continue; }
                entries.push(Entry { p: rp.clone(), d: true, s: 0 });
                stack.push((e.path(), rp));
            } else {
                let s = e.metadata().map(|m| m.len()).unwrap_or(0);
                entries.push(Entry { p: rp, d: false, s });
            }
            if entries.len() >= MAX_ENTRIES { truncated = true; break 'outer; }
        }
    }
    entries.sort_by(|a, b| a.p.cmp(&b.p));
    Ok(Tree { entries, truncated })
}

/// Aperçu texte d'un fichier : jamais un secret, jamais du binaire, 200 Ko au plus.
#[tauri::command(async)]
pub fn dev_read(root: String, path: String) -> Result<String, String> {
    let p = crate::safe(&root, &path)?;
    let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    if is_secret_name(&name) { return Err("fichier secret : aucun aperçu".into()); }
    let meta = fs::metadata(&p).map_err(|e| e.to_string())?;
    if !meta.is_file() { return Err("pas un fichier".into()); }
    if meta.len() > MAX_PREVIEW { return Err(format!("fichier trop gros pour l'aperçu ({} Ko)", meta.len() / 1024)); }
    let bytes = fs::read(&p).map_err(|e| e.to_string())?;
    if bytes.iter().take(8000).any(|b| *b == 0) { return Err("fichier binaire".into()); }
    String::from_utf8(bytes).map_err(|_| "pas de l'UTF-8".to_string())
}

/// Les textes du projet pour dessiner sa carte, dans l'ordre demandé. Un secret, un binaire, un fichier illisible ou énorme donne `None`.
#[tauri::command(async)]
pub fn dev_sources(root: String, paths: Vec<String>) -> Vec<Option<String>> {
    paths.iter().map(|path| {
        let p = crate::safe(&root, path).ok()?;
        if is_secret_name(&p.file_name()?.to_string_lossy()) { return None; }
        let meta = fs::metadata(&p).ok()?;
        if !meta.is_file() || meta.len() > MAX_SOURCE { return None; }
        let bytes = fs::read(&p).ok()?;
        if bytes.iter().take(8000).any(|b| *b == 0) { return None; }
        String::from_utf8(bytes).ok()
    }).collect()
}

/* ---------- git (lecture seule : status, log, remote, check-ignore) ---------- */
/// Ouvrir un projet ou travailler dans la copie d'une IA ne doit lancer aucun programme venu du dépôt : ni crochet, ni surveillance de fichiers.
/// `/dev/null` et non un nom relatif : un dossier de ce nom pourrait être créé dans la copie par l'IA elle-même.
pub const GIT_SAFE: [&str; 4] = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];
fn git(root: &str, args: &[&str]) -> Result<(bool, String), String> {
    let mut c = Command::new("git");
    c.args(GIT_SAFE).arg("--no-optional-locks").arg("-C").arg(root).args(args).env("GIT_TERMINAL_PROMPT", "0").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
    let out = c.output().map_err(|_| "git introuvable sur cet ordinateur".to_string())?;
    Ok((out.status.success(), String::from_utf8_lossy(&out.stdout).to_string()))
}

#[derive(Serialize, Debug, PartialEq, Default)]
pub struct Status { branch: String, upstream: String, ahead: u32, behind: u32, changed: Vec<(String, String)> }

/// Lit la sortie de `git status --porcelain=v1 -b`.
pub fn parse_status(text: &str) -> Status {
    let mut s = Status::default();
    for (i, line) in text.lines().enumerate() {
        if i == 0 && line.starts_with("## ") {
            let h = &line[3..];
            let (head, extra) = match h.find(" [") { Some(k) => (&h[..k], &h[k + 2..h.len().saturating_sub(1)]), None => (h, "") };
            match head.split_once("...") { Some((b, u)) => { s.branch = b.to_string(); s.upstream = u.to_string(); } None => s.branch = head.replace("No commits yet on ", "").to_string() }
            for part in extra.split(", ") {
                if let Some(n) = part.strip_prefix("ahead ") { s.ahead = n.parse().unwrap_or(0); }
                if let Some(n) = part.strip_prefix("behind ") { s.behind = n.parse().unwrap_or(0); }
            }
        } else if line.len() > 3 {
            s.changed.push((line[..2].trim().to_string(), line[3..].trim_matches('"').to_string()));
        }
    }
    s
}

/// Adresse distante sans identifiants (« https://user:jeton@hote » devient « https://hote »).
pub fn clean_remote(url: &str) -> String {
    let u = url.trim();
    if let Some(i) = u.find("://") {
        let (scheme, rest) = u.split_at(i + 3);
        let end = rest.find('/').unwrap_or(rest.len());
        let auth = &rest[..end];
        if let Some(at) = auth.rfind('@') { return format!("{}{}{}", scheme, &auth[at + 1..], &rest[end..]); }
    }
    u.to_string()
}

#[derive(Serialize)]
pub struct Commit { h: String, a: String, w: String, s: String }
#[derive(Serialize)]
pub struct GitInfo { status: Status, remote: String, commits: Vec<Commit> }

/* ---------- toutes les branches (lecture seule) ---------- */
#[derive(Serialize)]
pub struct Branch { name: String, remote: bool, current: bool, when: String, author: String, subject: String, ahead: u32, behind: u32 }
#[derive(Serialize)]
pub struct Node { h: String, p: Vec<String>, r: String, a: String, w: String, s: String }
#[derive(Serialize)]
pub struct Branches { base: String, branches: Vec<Branch>, log: Vec<Node> }

pub fn branches(path: &str) -> Result<Branches, String> {
    if !Path::new(path).is_dir() { return Err("dossier introuvable".into()); }
    let (ok, inside) = git(path, &["rev-parse", "--is-inside-work-tree"])?;
    if !ok || inside.trim() != "true" { return Err("Ce dossier n'est pas un dépôt git.".into()); }
    let head = git(path, &["rev-parse", "--abbrev-ref", "HEAD"])?.1.trim().to_string();
    let exists = |b: &str| git(path, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{b}")]).map(|x| x.0).unwrap_or(false);
    let base = ["main", "master"].iter().find(|b| exists(b)).map(|b| b.to_string()).unwrap_or_else(|| head.clone());
    let refs = git(path, &["for-each-ref", "--sort=-committerdate", "--format=%(refname)%1f%(committerdate:relative)%1f%(authorname)%1f%(contents:subject)", "refs/heads", "refs/remotes"])?.1;
    let mut list = vec![];
    for line in refs.lines() {
        let v: Vec<&str> = line.split('\u{1f}').collect();
        if v.len() != 4 || v[0].ends_with("/HEAD") { continue; }
        let (name, remote) = match v[0].strip_prefix("refs/heads/") { Some(n) => (n, false), None => (v[0].trim_start_matches("refs/remotes/"), true) };
        // Une branche distante qui a son double en local n'apporte rien.
        if remote && name.split_once('/').map(|(_, short)| exists(short)).unwrap_or(false) { continue; }
        if list.len() >= 40 { break; }
        let counts = git(path, &["rev-list", "--left-right", "--count", &format!("{base}...{}", v[0])])?.1;
        let mut c = counts.split_whitespace().map(|n| n.parse::<u32>().unwrap_or(0));
        let (behind, ahead) = (c.next().unwrap_or(0), c.next().unwrap_or(0));
        list.push(Branch { name: name.into(), remote, current: !remote && name == head, when: v[1].into(), author: v[2].into(), subject: v[3].into(), ahead, behind });
    }
    let raw = git(path, &["log", "--branches", "--remotes", "HEAD", "--date-order", "-n", "120", "--pretty=format:%h%x1f%p%x1f%D%x1f%an%x1f%ar%x1f%s"])?.1;
    let log = raw.lines().filter_map(|l| { let v: Vec<&str> = l.split('\u{1f}').collect(); (v.len() == 6).then(|| Node { h: v[0].into(), p: v[1].split_whitespace().map(String::from).collect(), r: v[2].into(), a: v[3].into(), w: v[4].into(), s: v[5].into() }) }).collect();
    Ok(Branches { base, branches: list, log })
}

#[tauri::command(async)]
pub fn dev_branches(path: String) -> Result<Branches, String> { branches(&path) }

#[tauri::command(async)]
pub fn dev_git(path: String) -> Result<GitInfo, String> {
    if !Path::new(&path).is_dir() { return Err("dossier introuvable".into()); }
    let (ok, inside) = git(&path, &["rev-parse", "--is-inside-work-tree"])?;
    if !ok || inside.trim() != "true" { return Err("Ce dossier n'est pas un dépôt git.".into()); }
    let status = parse_status(&git(&path, &["status", "--porcelain=v1", "-b", "--untracked-files=all"])?.1);
    let remote = git(&path, &["remote", "get-url", "origin"]).map(|(ok, t)| if ok { clean_remote(&t) } else { String::new() }).unwrap_or_default();
    let log = git(&path, &["log", "-n", "20", "--pretty=format:%h%x1f%an%x1f%ar%x1f%s"]).map(|x| x.1).unwrap_or_default();
    let commits = log.lines().filter_map(|l| { let v: Vec<&str> = l.split('\u{1f}').collect(); (v.len() == 4).then(|| Commit { h: v[0].into(), a: v[1].into(), w: v[2].into(), s: v[3].into() }) }).collect();
    Ok(GitInfo { status, remote, commits })
}

/* ---------- partage git : récupérer / pousser, sur demande de l'humain uniquement (jamais par MCP) ---------- */
/// Actions permises : liste fermée, jamais d'argument libre.
pub fn sync_args(action: &str) -> Option<Vec<&'static str>> {
    match action { "fetch" => Some(vec!["fetch", "--prune"]), "pull" => Some(vec!["pull", "--ff-only"]), "push" => Some(vec!["push"]), _ => None }
}
fn git_all(root: &str, args: &[&str]) -> Result<(bool, String), String> {
    let mut c = Command::new("git");
    // Récupérer ou envoyer est demandé par l'utilisateur : ses crochets restent, pas la surveillance de fichiers du dépôt.
    c.args(["-c", "core.fsmonitor=false", "-C"]).arg(root).args(args).env("GIT_TERMINAL_PROMPT", "0").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
    let out = c.output().map_err(|_| "git introuvable sur cet ordinateur".to_string())?;
    let mut t = String::from_utf8_lossy(&out.stdout).to_string(); t.push_str(&String::from_utf8_lossy(&out.stderr));
    Ok((out.status.success(), t.trim().chars().take(600).collect()))
}
#[tauri::command]
pub async fn dev_git_sync(path: String, action: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut args = sync_args(&action).ok_or("action refusée")?;
        if !Path::new(&path).is_dir() { return Err("dossier introuvable".to_string()); }
        let (ok, inside) = git(&path, &["rev-parse", "--is-inside-work-tree"])?;
        if !ok || inside.trim() != "true" { return Err("Ce dossier n'est pas un dépôt git.".into()); }
        if git(&path, &["remote", "get-url", "origin"]).map(|x| !x.0).unwrap_or(true) { return Err("Aucun dépôt distant « origin » : ajoute-le d'abord (git remote add origin …).".into()); }
        // Première publication d'une branche : on la relie à origin, sans jamais forcer.
        let st = parse_status(&git(&path, &["status", "--porcelain=v1", "-b"])?.1);
        let branch;
        if action == "push" && st.upstream.is_empty() && !st.branch.is_empty() { branch = st.branch.clone(); args = vec!["push", "-u", "origin", &branch]; }
        let (ok, out) = git_all(&path, &args)?;
        if ok { Ok(if out.is_empty() { "fait".into() } else { out }) } else { Err(if out.is_empty() { "git a échoué".into() } else { out }) }
    }).await.map_err(|e| e.to_string())?
}

/* ---------- variables d'environnement ---------- */
#[derive(Serialize, Debug, PartialEq)]
pub struct EnvVar { file: String, key: String, len: usize, secret: bool, empty: bool }
#[derive(Serialize)]
pub struct EnvFile { file: String, example: bool, ignored: Option<bool>, vars: Vec<EnvVar> }

fn looks_secret(key: &str, value: &str) -> bool {
    let k = key.to_uppercase();
    ["KEY", "SECRET", "TOKEN", "PASS", "PWD", "PRIVATE", "CREDENTIAL", "AUTH", "DSN", "SIGN"].iter().any(|w| k.contains(w)) || (value.contains("://") && value.contains('@'))
}

/// Lit des lignes KEY=VALUE ; la valeur est rendue à l'appelant (qui décide de la garder ou de n'en garder que la longueur).
pub fn parse_env(text: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for line in text.lines() {
        let l = line.trim();
        if l.is_empty() || l.starts_with('#') { continue; }
        let l = l.strip_prefix("export ").unwrap_or(l);
        let Some((k, v)) = l.split_once('=') else { continue };
        let k = k.trim();
        if k.is_empty() || !k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') || k.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(true) { continue; }
        let mut v = v.trim();
        if v.len() >= 2 && ((v.starts_with('"') && v.ends_with('"')) || (v.starts_with('\'') && v.ends_with('\''))) { v = &v[1..v.len() - 1]; }
        out.push((k.to_string(), v.to_string()));
    }
    out
}

fn env_files(root: &Path) -> Vec<String> {
    let mut found = Vec::new();
    let mut stack = vec![(root.to_path_buf(), String::new(), 0u8)];
    while let Some((dir, rel, depth)) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() { continue; }
            let rp = if rel.is_empty() { name.clone() } else { format!("{}/{}", rel, name) };
            if ft.is_dir() { if depth < 3 && !SKIP.contains(&name.as_str()) { stack.push((e.path(), rp, depth + 1)); } }
            else if name.to_lowercase().starts_with(".env") { found.push(rp); }
        }
    }
    found.sort();
    found
}

/// Variables par fichier : noms, longueurs et indices, jamais les valeurs.
#[tauri::command(async)]
pub fn dev_env(path: String) -> Result<Vec<EnvFile>, String> {
    let root = Path::new(&path);
    if !root.is_dir() { return Err("dossier introuvable".into()); }
    let mut out = Vec::new();
    for rel in env_files(root) {
        let name = rel.rsplit('/').next().unwrap_or(&rel).to_string();
        let example = !is_secret_name(&name);
        let text = fs::read_to_string(root.join(&rel)).unwrap_or_default();
        let vars = parse_env(&text).into_iter().map(|(k, v)| EnvVar { file: rel.clone(), secret: looks_secret(&k, &v), len: v.chars().count(), empty: v.is_empty(), key: k }).collect();
        let ignored = if example { None } else { git(&path, &["check-ignore", "-q", &rel]).ok().map(|(ok, _)| ok) };
        out.push(EnvFile { file: rel, example, ignored, vars });
    }
    Ok(out)
}

/// Une valeur, sur geste explicite de la personne devant l'écran. Jamais appelée par le MCP.
#[tauri::command(async)]
pub fn dev_env_reveal(root: String, file: String, key: String) -> Result<Option<String>, String> {
    let p = crate::safe(&root, &file)?;
    let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    if !name.to_lowercase().starts_with(".env") { return Err("pas un fichier d'environnement".into()); }
    let text = fs::read_to_string(&p).map_err(|e| e.to_string())?;
    Ok(parse_env(&text).into_iter().find(|(k, _)| *k == key).map(|(_, v)| v))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noms_secrets() {
        for n in [".env", ".env.local", ".env.production", "id_rsa", "server.pem", "api.key", ".npmrc", "credentials.json"] { assert!(is_secret_name(n), "{}", n); }
        for n in [".env.example", ".env.sample", "main.rs", "README.md", "keyboard.ts"] { assert!(!is_secret_name(n), "{}", n); }
    }
    #[test]
    fn textes_du_projet_sans_secret_ni_sortie_du_dossier() {
        let dir = std::env::temp_dir().join(format!("vaultimate-sources-{}", std::process::id()));
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::write(dir.join("src/a.ts"), "x".repeat(300 * 1024)).unwrap();
        fs::write(dir.join(".env"), "CLE=1").unwrap();
        let got = dev_sources(dir.to_string_lossy().to_string(), ["src/a.ts", ".env", "absent.ts", "../a.ts"].map(String::from).to_vec());
        let _ = fs::remove_dir_all(&dir);
        assert_eq!(got.iter().map(Option::is_some).collect::<Vec<_>>(), [true, false, false, false]);
    }
    #[test]
    fn statut_git() {
        let s = parse_status("## main...origin/main [ahead 2, behind 1]\n M src/a.rs\n?? new.txt\nA  b.md\n");
        assert_eq!((s.branch.as_str(), s.upstream.as_str(), s.ahead, s.behind), ("main", "origin/main", 2, 1));
        assert_eq!(s.changed, vec![("M".into(), "src/a.rs".into()), ("??".into(), "new.txt".into()), ("A".into(), "b.md".into())]);
        let n = parse_status("## No commits yet on dev\n");
        assert_eq!(n.branch, "dev");
    }
    #[test]
    fn adresse_sans_identifiants() {
        assert_eq!(clean_remote("https://user:ghp_secret@github.com/a/b.git\n"), "https://github.com/a/b.git");
        assert_eq!(clean_remote("https://github.com/a/b.git"), "https://github.com/a/b.git");
        assert_eq!(clean_remote("git@github.com:a/b.git"), "git@github.com:a/b.git");
    }
    #[test]
    fn lecture_env() {
        let v = parse_env("# c\nA=1\nexport B=\"deux mots\"\nC='x'\n1BAD=3\nD = 4\nnoequal\nURL=postgres://u:p@h/db\n");
        assert_eq!(v, vec![("A".into(), "1".into()), ("B".into(), "deux mots".into()), ("C".into(), "x".into()), ("D".into(), "4".into()), ("URL".into(), "postgres://u:p@h/db".into())]);
        assert!(looks_secret("API_TOKEN", "x") && looks_secret("URL", "postgres://u:p@h/db") && !looks_secret("PORT", "80"));
    }
    #[test]
    fn dossier_reel_sans_fuite() {
        let d = std::env::temp_dir().join(format!("vh-dev-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("src")).unwrap(); fs::create_dir_all(d.join("node_modules/x")).unwrap();
        fs::write(d.join("src/main.rs"), "fn main() {}\n").unwrap();
        fs::write(d.join(".env"), "API_TOKEN=sk-SUPERSECRET\nPORT=80\n").unwrap();
        fs::write(d.join("node_modules/x/a.js"), "x").unwrap();
        let root = d.to_string_lossy().to_string();
        let t = dev_tree(root.clone()).unwrap();
        assert!(t.entries.iter().any(|e| e.p == "src/main.rs") && !t.entries.iter().any(|e| e.p.contains("node_modules")));
        assert!(dev_read(root.clone(), ".env".into()).is_err(), "pas d'aperçu d'un secret");
        assert!(dev_read(root.clone(), "src/main.rs".into()).unwrap().contains("fn main"));
        let env = dev_env(root.clone()).unwrap();
        let json = serde_json::to_string(&env).unwrap();
        assert!(!json.contains("SUPERSECRET"), "la valeur ne doit pas sortir de dev_env");
        assert_eq!(env[0].vars.len(), 2);
        assert!(env[0].vars[0].secret && env[0].vars[0].len == 14);
        assert_eq!(dev_env_reveal(root.clone(), ".env".into(), "PORT".into()).unwrap(), Some("80".into()));
        assert!(dev_env_reveal(root.clone(), "src/main.rs".into(), "x".into()).is_err());
        if git(&root, &["init", "-q"]).map(|x| x.0).unwrap_or(false) {
            fs::write(d.join(".gitignore"), ".env\n").unwrap();
            let g = dev_git(root.clone()).unwrap();
            assert!(g.status.changed.iter().any(|c| c.1 == "src/main.rs"));
            assert!(!g.status.changed.iter().any(|c| c.1 == ".env"), "ignoré par git");
            assert_eq!(dev_env(root.clone()).unwrap()[0].ignored, Some(true));
        }
        let _ = fs::remove_dir_all(&d);
    }
}

#[cfg(test)]
mod sync_tests {
    use super::sync_args;
    #[test]
    fn seules_trois_actions_sans_force() {
        assert_eq!(sync_args("pull").unwrap(), vec!["pull", "--ff-only"]);
        assert!(sync_args("push").unwrap().iter().all(|a| !a.contains("force")));
        assert!(sync_args("reset --hard").is_none() && sync_args("clean").is_none() && sync_args("").is_none());
    }
}
