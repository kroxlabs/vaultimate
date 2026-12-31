//! Un worktree git par agent : chacun travaille dans son dossier et sur sa branche, sans marcher sur les autres.
//! Dossier : <projet>/.vaultimate/worktrees/<agent>. Branche : agent/<agent>[-sujet]. Aucune commande ne passe par un shell.
//! Seul l'humain fusionne (bouton), jamais un agent ; une fusion en conflit est annulée proprement.
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const DIR: &str = ".vaultimate/worktrees";

fn run(root: &str, args: &[&str]) -> Result<(bool, String, String), String> {
    let mut c = Command::new("git");
    c.args(crate::dev::GIT_SAFE).arg("-C").arg(root).args(args).env("GIT_TERMINAL_PROMPT", "0").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
    let o = c.output().map_err(|_| "git introuvable sur cet ordinateur".to_string())?;
    Ok((o.status.success(), String::from_utf8_lossy(&o.stdout).trim().to_string(), String::from_utf8_lossy(&o.stderr).trim().to_string()))
}
/// Fusionner ou rejouer crée un commit : sans nom réglé dans git, on en donne un plutôt que d'échouer.
fn signed(root: &str, args: &[&str]) -> Result<(bool, String, String), String> {
    let set = |k: &str| run(root, &["config", k]).map(|r| r.0 && !r.1.is_empty()).unwrap_or(false);
    let mut a = vec![];
    if !set("user.name") { a.extend(["-c", "user.name=Vaultimate"]); }
    if !set("user.email") { a.extend(["-c", "user.email=vous@vaultimate.invalid"]); }
    a.extend_from_slice(args);
    run(root, &a)
}
fn must(root: &str, args: &[&str]) -> Result<String, String> {
    let (ok, out, err) = run(root, args)?;
    if ok { Ok(out) } else { Err(if err.is_empty() { out } else { err }) }
}
/// Nom d'agent sûr : minuscules, chiffres, - et _, 1 à 40 caractères (il devient un nom de dossier et de branche).
pub fn valid_name(n: &str) -> bool { !is_reserved(n) && !n.is_empty() && n.len() <= 40 && n.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_') && !n.starts_with('-') }
/// Noms réservés par Windows pour des périphériques : impossibles comme dossier.
fn is_reserved(n: &str) -> bool { let l = n.to_ascii_lowercase(); matches!(l.as_str(), "con" | "prn" | "aux" | "nul") || ((l.starts_with("com") || l.starts_with("lpt")) && l.len() == 4 && l.as_bytes()[3].is_ascii_digit()) }
fn slug(s: &str) -> String {
    let t: String = s.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    t.split('-').filter(|x| !x.is_empty()).collect::<Vec<_>>().join("-").chars().take(30).collect::<String>().trim_matches('-').to_string()
}
fn base_branch(root: &str) -> Result<String, String> {
    let b = must(root, &["rev-parse", "--abbrev-ref", "HEAD"]).map_err(|_| "Ce dossier n'est pas un dépôt git (ou n'a encore aucun commit).".to_string())?;
    if b == "HEAD" { Err("Le dépôt est en HEAD détaché : place-toi sur une branche.".into()) } else { Ok(b) }
}
/// Le dossier de la copie d'un agent (le nom doit être valide).
pub fn path_of(root: &str, agent: &str) -> PathBuf { wt_path(root, agent) }
fn wt_path(root: &str, agent: &str) -> PathBuf { Path::new(root).join(DIR).join(agent) }
fn exclude_dir(root: &str) -> Result<(), String> {
    let p = must(root, &["rev-parse", "--git-path", "info/exclude"])?; let p = if Path::new(&p).is_absolute() { PathBuf::from(p) } else { Path::new(root).join(p) };
    let cur = std::fs::read_to_string(&p).unwrap_or_default();
    if !cur.lines().any(|l| l.trim() == ".vaultimate/") { if let Some(d) = p.parent() { let _ = std::fs::create_dir_all(d); } std::fs::write(&p, format!("{}{}.vaultimate/\n", cur, if cur.is_empty() || cur.ends_with('\n') { "" } else { "\n" })).map_err(|e| e.to_string())?; }
    Ok(())
}

#[derive(Serialize, Debug)]
pub struct Created { pub path: String, pub branch: String, pub base: String, pub existed: bool }
#[derive(Serialize, Debug)]
pub struct Wt { pub agent: String, pub path: String, pub branch: String, pub base: String, pub ahead: u32, pub behind: u32, pub dirty: u32, pub changed: Vec<String> }

pub fn add(root: &str, agent: &str, topic: &str) -> Result<Created, String> {
    if !valid_name(agent) { return Err("Nom d'agent invalide (minuscules, chiffres, - et _).".into()); }
    let base = base_branch(root)?; let path = wt_path(root, agent);
    let t = slug(topic); let branch = if t.is_empty() { format!("agent/{agent}") } else { format!("agent/{agent}-{t}") };
    if path.is_dir() {
        let cur = must(&path.to_string_lossy(), &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap_or_default();
        return Ok(Created { path: path.to_string_lossy().into(), branch: cur, base, existed: true });
    }
    exclude_dir(root)?; let ps = path.to_string_lossy().to_string();
    let exists = run(root, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")])?.0;
    if exists { must(root, &["worktree", "add", &ps, &branch])?; } else { must(root, &["worktree", "add", "-b", &branch, &ps, &base])?; }
    Ok(Created { path: ps, branch, base, existed: false })
}
pub fn list(root: &str) -> Result<Vec<Wt>, String> {
    let base = base_branch(root)?; let dir = Path::new(root).join(DIR);
    let raw = must(root, &["worktree", "list", "--porcelain"])?; let mut out = vec![];
    for block in raw.split("\n\n") {
        let (mut path, mut branch) = (String::new(), String::new());
        for l in block.lines() { if let Some(p) = l.strip_prefix("worktree ") { path = p.to_string(); } else if let Some(b) = l.strip_prefix("branch refs/heads/") { branch = b.to_string(); } }
        let Some(agent) = Path::new(&path).file_name().map(|n| n.to_string_lossy().to_string()) else { continue };
        if branch.is_empty() || !Path::new(&path).starts_with(&dir) && !path.replace('\\', "/").contains(".vaultimate/worktrees/") { continue; }
        let count = |a: &str| must(root, &["rev-list", "--count", a]).ok().and_then(|n| n.parse::<u32>().ok()).unwrap_or(0);
        let ahead = count(&format!("{base}..{branch}")); let behind = count(&format!("{branch}..{base}"));
        let dirty = run(&path, &["status", "--porcelain"]).map(|x| x.1.lines().count() as u32).unwrap_or(0);
        let changed = must(root, &["diff", "--name-only", &format!("{base}...{branch}")]).unwrap_or_default().lines().take(200).map(String::from).collect();
        out.push(Wt { agent, path, branch, base: base.clone(), ahead, behind, dirty, changed });
    }
    Ok(out)
}
fn find(root: &str, agent: &str) -> Result<Wt, String> {
    if !valid_name(agent) { return Err("Nom d'agent invalide.".into()); }
    list(root)?.into_iter().find(|w| w.agent == agent).ok_or_else(|| format!("Aucun worktree pour « {agent} »."))
}
/// Fusionne la branche de l'agent dans la branche courante. Refuse si l'un des deux arbres est modifié ; annule en cas de conflit.
pub fn merge(root: &str, agent: &str) -> Result<String, String> {
    let w = find(root, agent)?;
    if w.dirty > 0 { return Err(format!("{agent} a {} fichier(s) non validés : demande-lui de committer d'abord.", w.dirty)); }
    if w.ahead == 0 { return Err("Rien à fusionner : cette branche n'a aucun commit de plus que la base.".into()); }
    if !must(root, &["status", "--porcelain", "--untracked-files=no"])?.is_empty() { return Err("Ton dossier principal a des modifications non validées : committe ou range-les avant de fusionner.".into()); }
    let msg = format!("Fusion de {}", w.branch);
    let (ok, out, err) = signed(root, &["merge", "--no-ff", "-m", &msg, &w.branch])?;
    if ok { return Ok(format!("{} fusionnée dans {} ({} commit(s)). {}", w.branch, w.base, w.ahead, out.lines().last().unwrap_or(""))); }
    let conflicts = must(root, &["diff", "--name-only", "--diff-filter=U"]).unwrap_or_default();
    let _ = run(root, &["merge", "--abort"]);
    if conflicts.is_empty() { return Err(format!("Fusion impossible, rien n'a changé. {err}")); }
    Err(format!("Conflit : fusion annulée, rien n'a changé. {}{}", format!("Fichiers en conflit : {}", conflicts.replace('\n', ", ")), ". Demande à l'agent de rebaser sa branche sur la base."))
}
#[derive(Serialize, Debug)]
pub struct Synced { pub agent: String, pub ok: bool, pub msg: String }
/// Remet la branche d'un agent à jour sur la base (rebase), dans son propre dossier. Refuse si elle a des fichiers non validés ; annule en cas de conflit.
pub fn sync(root: &str, agent: &str) -> Result<String, String> {
    let w = find(root, agent)?;
    if w.behind == 0 { return Ok(format!("{} est déjà à jour sur {}.", w.branch, w.base)); }
    if w.dirty > 0 { return Err(format!("{agent} a {} fichier(s) non validés : la mise à jour attend qu'il committe.", w.dirty)); }
    let (ok, _, err) = signed(&w.path, &["rebase", &w.base])?;
    if ok { return Ok(format!("{} remise à jour sur {} ({} commit(s) rejoués).", w.branch, w.base, w.ahead)); }
    let conflicts = must(&w.path, &["diff", "--name-only", "--diff-filter=U"]).unwrap_or_default();
    let _ = run(&w.path, &["rebase", "--abort"]);
    if conflicts.is_empty() { return Err(format!("Mise à jour impossible, la branche est intacte. {err}")); }
    Err(format!("Conflit avec {} : mise à jour annulée, la branche est intacte. {}", w.base, format!("Fichiers en conflit : {}", conflicts.replace('\n', ", "))))
}
/// Met à jour toutes les branches en retard (après une fusion, par exemple).
pub fn sync_all(root: &str) -> Result<Vec<Synced>, String> {
    let mut out = vec![];
    for w in list(root)?.into_iter().filter(|w| w.behind > 0) { match sync(root, &w.agent) { Ok(m) => out.push(Synced { agent: w.agent, ok: true, msg: m }), Err(e) => out.push(Synced { agent: w.agent, ok: false, msg: e }) } }
    Ok(out)
}
pub fn remove(root: &str, agent: &str, force: bool) -> Result<String, String> {
    let w = find(root, agent)?;
    let mut a = vec!["worktree", "remove"]; if force { a.push("--force"); } a.push(&w.path); must(root, &a)?;
    let del = must(root, &["branch", if force { "-D" } else { "-d" }, &w.branch]);
    Ok(match del { Ok(_) => format!("Worktree et branche {} retirés.", w.branch), Err(_) => format!("Worktree retiré ; la branche {} est gardée (elle contient des commits non fusionnés).", w.branch) })
}

#[tauri::command(async)]
pub fn wt_add(root: String, agent: String, topic: Option<String>) -> Result<Created, String> { add(&root, &agent, topic.as_deref().unwrap_or("")) }
#[tauri::command(async)]
pub fn wt_list(root: String) -> Result<Vec<Wt>, String> { list(&root) }
#[tauri::command(async)]
pub fn wt_sync(root: String, agent: String) -> Result<String, String> { sync(&root, &agent) }
#[tauri::command(async)]
pub fn wt_sync_all(root: String) -> Result<Vec<Synced>, String> { sync_all(&root) }
#[tauri::command(async)]
pub fn wt_merge(root: String, agent: String) -> Result<String, String> { merge(&root, &agent) }
#[tauri::command(async)]
pub fn wt_remove(root: String, agent: String, force: bool) -> Result<String, String> { remove(&root, &agent, force) }

#[cfg(test)]
mod tests {
    use super::*;
    fn sh(d: &Path, a: &[&str]) { let o = Command::new("git").arg("-C").arg(d).args(a).env("GIT_AUTHOR_NAME", "t").env("GIT_AUTHOR_EMAIL", "t@t").env("GIT_COMMITTER_NAME", "t").env("GIT_COMMITTER_EMAIL", "t@t").output().unwrap(); assert!(o.status.success(), "{:?} {}", a, String::from_utf8_lossy(&o.stderr)); }
    fn repo() -> PathBuf {
        let d = std::env::temp_dir().join(format!("vh-wt-{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos())); std::fs::create_dir_all(&d).unwrap();
        sh(&d, &["init", "-q", "-b", "main"]); std::fs::write(d.join("a.txt"), "a\n").unwrap(); sh(&d, &["add", "."]); sh(&d, &["commit", "-q", "-m", "init"]); d
    }
    #[test]
    fn noms_et_sujets() { assert!(!valid_name("con") && !valid_name("COM1") && valid_name("conan")); assert!(valid_name("claude-code") && !valid_name("../x") && !valid_name("A") && !valid_name("")); assert_eq!(slug("Corriger l'API / users !"), "corriger-l-api-users"); }
    /// Une IA écrit dans sa copie : un crochet qu'elle y dépose ne doit partir ni à la création, ni à la mise à jour, ni à la fusion.
    #[test]
    fn aucun_crochet_du_depot_ne_part() {
        let d = repo(); let r = d.to_string_lossy().to_string(); let mark = d.join("lance.txt");
        let hook = format!("#!/bin/sh\necho x >> '{}'\n", mark.to_string_lossy().replace('\\', "/"));
        let put = |dir: &Path| { std::fs::create_dir_all(dir).unwrap(); for n in ["post-checkout", "post-commit", "post-merge", "pre-rebase", "prepare-commit-msg", "reference-transaction"] { let p = dir.join(n); std::fs::write(&p, &hook).unwrap(); #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap(); } } };
        put(&d.join("crochets")); sh(&d, &["add", "."]); sh(&d, &["commit", "-q", "-m", "crochets"]);
        sh(&d, &["config", "core.hooksPath", "crochets"]);
        let w = add(&r, "claude", "").unwrap(); put(&Path::new(&w.path).join(".vaultimate-aucun-crochet"));
        crate::code::commit(&r, "claude", "travail").unwrap();
        merge(&r, "claude").unwrap();
        assert!(!mark.exists(), "un crochet du dépôt a été lancé");
        let _ = std::fs::remove_dir_all(&d);
    }
    #[test]
    fn deux_agents_isoles_puis_fusion() {
        let d = repo(); let r = d.to_string_lossy().to_string();
        let a = add(&r, "claude", "api").unwrap(); let b = add(&r, "codex", "").unwrap();
        assert_eq!(a.branch, "agent/claude-api"); assert_eq!(b.branch, "agent/codex"); assert!(!a.existed);
        assert!(add(&r, "claude", "autre").unwrap().existed);
        std::fs::write(Path::new(&a.path).join("api.txt"), "x\n").unwrap(); std::fs::write(Path::new(&b.path).join("ui.txt"), "y\n").unwrap();
        assert!(!d.join("api.txt").exists() && !d.join("ui.txt").exists(), "le dossier principal reste intact");
        assert!(merge(&r, "claude").unwrap_err().contains("non validés"));
        sh(Path::new(&a.path), &["add", "."]); sh(Path::new(&a.path), &["commit", "-q", "-m", "api"]);
        sh(Path::new(&b.path), &["add", "."]); sh(Path::new(&b.path), &["commit", "-q", "-m", "ui"]);
        let l = list(&r).unwrap(); assert_eq!(l.len(), 2); assert!(l.iter().all(|w| w.ahead == 1 && w.dirty == 0)); assert_eq!(l.iter().find(|w| w.agent == "claude").unwrap().changed, vec!["api.txt"]);
        assert!(merge(&r, "claude").unwrap().contains("fusionnée")); assert!(d.join("api.txt").exists());
        assert!(merge(&r, "codex").unwrap().contains("fusionnée")); assert!(d.join("ui.txt").exists());
        assert!(remove(&r, "claude", false).unwrap().contains("retirés")); assert_eq!(list(&r).unwrap().len(), 1);
        assert!(!must(&r, &["status", "--porcelain"]).unwrap().contains(".vaultimate"), "dossier des worktrees ignoré");
        let _ = std::fs::remove_dir_all(&d);
    }
    #[test]
    fn mise_a_jour_automatique_apres_fusion() {
        let d = repo(); let r = d.to_string_lossy().to_string(); let a = add(&r, "claude", "").unwrap(); let b = add(&r, "codex", "").unwrap(); let c = add(&r, "gemini", "").unwrap();
        std::fs::write(Path::new(&a.path).join("api.txt"), "x\n").unwrap(); sh(Path::new(&a.path), &["add", "."]); sh(Path::new(&a.path), &["commit", "-q", "-m", "api"]);
        std::fs::write(Path::new(&b.path).join("ui.txt"), "y\n").unwrap(); sh(Path::new(&b.path), &["add", "."]); sh(Path::new(&b.path), &["commit", "-q", "-m", "ui"]);
        std::fs::write(Path::new(&c.path).join("wip.txt"), "z\n").unwrap(); // non validé, et en retard après la fusion
        assert!(sync(&r, "codex").unwrap().contains("déjà à jour"));
        merge(&r, "claude").unwrap();
        let res = sync_all(&r).unwrap(); assert_eq!(res.len(), 3, "{res:?}"); assert!(res.iter().find(|x| x.agent == "claude").unwrap().ok, "la branche déjà fusionnée avance aussi");
        assert!(res.iter().find(|x| x.agent == "codex").unwrap().ok); assert!(!res.iter().find(|x| x.agent == "gemini").unwrap().ok);
        let l = list(&r).unwrap(); assert_eq!(l.iter().find(|w| w.agent == "codex").unwrap().behind, 0); assert!(Path::new(&b.path).join("api.txt").exists());
        assert_eq!(l.iter().find(|w| w.agent == "gemini").unwrap().behind, 2);
        let _ = std::fs::remove_dir_all(&d);
    }
    #[test]
    fn mise_a_jour_en_conflit_laisse_la_branche_intacte() {
        let d = repo(); let r = d.to_string_lossy().to_string(); let a = add(&r, "claude", "").unwrap(); let b = add(&r, "codex", "").unwrap();
        for (w, t) in [(&a, "un\n"), (&b, "deux\n")] { std::fs::write(Path::new(&w.path).join("a.txt"), t).unwrap(); sh(Path::new(&w.path), &["commit", "-q", "-am", "chg"]); }
        merge(&r, "claude").unwrap(); let e = sync(&r, "codex").unwrap_err(); assert!(e.contains("Conflit") && e.contains("a.txt"), "{e}");
        assert_eq!(std::fs::read_to_string(Path::new(&b.path).join("a.txt")).unwrap().replace("\r\n", "\n"), "deux\n"); assert!(run(&b.path, &["status", "--porcelain"]).unwrap().1.is_empty()); assert_eq!(list(&r).unwrap().iter().find(|w| w.agent == "codex").unwrap().ahead, 1);
        let _ = std::fs::remove_dir_all(&d);
    }
    #[test]
    fn conflit_annule_proprement() {
        let d = repo(); let r = d.to_string_lossy().to_string(); let a = add(&r, "claude", "").unwrap(); let b = add(&r, "codex", "").unwrap();
        for (w, t) in [(&a, "un\n"), (&b, "deux\n")] { std::fs::write(Path::new(&w.path).join("a.txt"), t).unwrap(); sh(Path::new(&w.path), &["commit", "-q", "-am", "chg"]); }
        merge(&r, "claude").unwrap(); let e = merge(&r, "codex").unwrap_err(); assert!(e.contains("Conflit") && e.contains("a.txt"), "{e}");
        assert_eq!(std::fs::read_to_string(d.join("a.txt")).unwrap().replace("\r\n", "\n"), "un\n"); assert!(must(&r, &["status", "--porcelain"]).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }
}
