//! Le code du projet pour les IA : chercher, lire, écrire, comparer, tester. Le même chemin pour toutes (Claude, Codex, clé d'API, modèle local).
//! Une IA n'écrit que dans SA copie (`.vaultimate/worktrees/<agent>`, voir worktree.rs) ; seul l'utilisateur fusionne.
//! La commande de test est écrite par l'utilisateur, dans la fenêtre : aucun outil ne la change.
use crate::dev::is_secret_name;
use crate::worktree;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};

const MAX_FILE: u64 = 400 * 1024;
const MAX_FILES: usize = 20_000;
const MAX_DIFF: usize = 400_000;
const WINDOW: usize = 12;

fn git(dir: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let mut c = Command::new("git");
    // Ni crochet, ni programme de comparaison du dépôt : ce que l'IA a écrit ne se lance pas par un simple commit.
    c.args(["-c", "core.hooksPath=.vaultimate-aucun-crochet", "-c", "commit.gpgsign=false", "-c", "core.quotePath=false", "-C"]).arg(dir).args(args).env("GIT_TERMINAL_PROMPT", "0").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
    let o = c.output().map_err(|_| "git introuvable sur cet ordinateur".to_string())?;
    if o.status.success() { Ok(o.stdout) } else { Err(String::from_utf8_lossy(&o.stderr).trim().chars().take(600).collect()) }
}
fn text(dir: &Path, args: &[&str]) -> Result<String, String> { Ok(String::from_utf8_lossy(&git(dir, args)?).trim_end().to_string()) }

/// La copie de l'agent, si elle existe.
fn own(root: &str, agent: &str) -> Option<PathBuf> { worktree::valid_name(agent).then(|| worktree::path_of(root, agent)).filter(|p| p.is_dir()) }
/// Où l'agent lit : sa copie, sinon le projet.
fn view(root: &str, agent: &str) -> PathBuf { own(root, agent).unwrap_or_else(|| PathBuf::from(root)) }

/// Chemin relatif simple, hors de git et des réglages de Vaultimate, jamais un fichier de secrets.
fn clean(rel: &str) -> Result<PathBuf, String> {
    let rel = rel.trim().replace('\\', "/");
    let rel = rel.strip_prefix("./").unwrap_or(&rel);
    let p = Path::new(rel);
    if rel.is_empty() || rel.len() > 400 || rel.contains([':', '\0']) || !p.components().all(|c| matches!(c, Component::Normal(_))) { return Err(format!("path refused: \"{rel}\" (give a path relative to the project)")); }
    for c in rel.split('/') {
        // Windows ignore les points et espaces de fin : « .git. » y désigne « .git ».
        let n = c.trim_end_matches(['.', ' ']).to_lowercase();
        if n.is_empty() || n == ".git" || n == ".vaultimate" || n.starts_with("git~") { return Err(format!("path refused: \"{rel}\"")); }
        if is_secret_name(&n) { return Err(format!("\"{rel}\" is a secrets file: never read or written")); }
    }
    Ok(p.to_path_buf())
}
/// Le même chemin dans `base`, sans jamais suivre un lien.
fn inside(base: &Path, rel: &str) -> Result<PathBuf, String> {
    let mut p = base.to_path_buf();
    for c in clean(rel)?.components() {
        p.push(c);
        if fs::symlink_metadata(&p).map(|m| m.file_type().is_symlink()).unwrap_or(false) { return Err(format!("\"{rel}\" goes through a link: refused")); }
    }
    Ok(p)
}
fn load(p: &Path) -> Option<String> {
    let m = fs::metadata(p).ok()?;
    if !m.is_file() || m.len() > MAX_FILE { return None; }
    let b = fs::read(p).ok()?;
    if b.iter().take(8000).any(|x| *x == 0) { return None; }
    String::from_utf8(b).ok()
}
/// Fichiers suivis ou nouveaux, sans ceux que .gitignore écarte.
fn files(base: &Path) -> Result<Vec<String>, String> {
    let raw = git(base, &["ls-files", "-z", "-co", "--exclude-standard"])?;
    let set: HashSet<String> = raw.split(|b| *b == 0).filter(|b| !b.is_empty()).map(|b| String::from_utf8_lossy(b).to_string()).collect();
    let mut v: Vec<String> = set.into_iter().filter(|f| clean(f).is_ok()).collect();
    v.sort(); v.truncate(MAX_FILES);
    Ok(v)
}

/* ---------- recherche ---------- */

/// Mots d'un texte de code : `getUserName` et `get_user_name` donnent get, user, name, plus le nom entier.
fn words(s: &str) -> Vec<String> {
    let mut out = vec![];
    for w in s.split(|c: char| !(c.is_alphanumeric() || c == '_')).filter(|w| w.len() > 1) {
        let mut parts: Vec<String> = vec![];
        let mut cur = String::new();
        let mut low = false;
        for c in w.chars() {
            if c == '_' || (c.is_uppercase() && low) { if !cur.is_empty() { parts.push(std::mem::take(&mut cur)); } }
            if c != '_' { cur.extend(c.to_lowercase()); }
            low = c.is_lowercase() || c.is_numeric();
        }
        if !cur.is_empty() { parts.push(cur); }
        if parts.len() > 1 { out.push(parts.concat()); }
        out.extend(parts.into_iter().filter(|p| p.len() > 1));
    }
    out
}
#[derive(Serialize, Debug)]
pub struct Found { pub path: String, pub line: usize, pub text: String }

/// Les passages du code qui répondent le mieux : mots rares d'abord (BM25), par blocs de quelques lignes ; une phrase exacte passe devant.
pub fn search(base: &Path, query: &str, folder: &str, limit: usize) -> Result<Vec<Found>, String> {
    let want: HashSet<String> = words(query).into_iter().collect();
    let exact = query.trim();
    if want.is_empty() && exact.is_empty() { return Err("query is required".into()); }
    let folder = folder.trim().trim_matches('/').replace('\\', "/");
    let mut blocks: Vec<(String, usize, String, HashMap<String, f64>, f64, bool)> = vec![];
    let (mut df, mut total): (HashMap<String, f64>, f64) = (HashMap::new(), 0.0);
    let mut count = 0f64;
    for f in files(base)? {
        if !folder.is_empty() && f != folder && !f.starts_with(&format!("{folder}/")) { continue; }
        let Some(t) = inside(base, &f).ok().and_then(|p| load(&p)) else { continue };
        let named: HashSet<String> = words(&f).into_iter().filter(|w| want.contains(w)).collect();
        let lines: Vec<&str> = t.lines().collect();
        for (i, chunk) in lines.chunks(WINDOW).enumerate() {
            let body = chunk.join("\n");
            let all = words(&body);
            count += 1.0; total += all.len() as f64;
            let mut tf: HashMap<String, f64> = HashMap::new();
            for w in &all { if want.contains(w) { *tf.entry(w.clone()).or_default() += 1.0; } }
            for w in &named { *tf.entry(w.clone()).or_default() += 1.5; }
            for w in tf.keys() { *df.entry(w.clone()).or_default() += 1.0; }
            let hit = exact.len() > 2 && body.contains(exact);
            if !tf.is_empty() || hit { blocks.push((f.clone(), i * WINDOW, body, tf, all.len() as f64, hit)); }
        }
    }
    let avg = (total / count.max(1.0)).max(1.0);
    let mut scored: Vec<(f64, usize)> = blocks.iter().enumerate().map(|(i, b)| {
        let s: f64 = b.3.iter().map(|(w, tf)| { let n = df[w]; (1.0 + (count - n + 0.5) / (n + 0.5)).ln() * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * b.4 / avg)) }).sum();
        (s * (1.0 + 0.5 * b.3.len() as f64 / want.len().max(1) as f64) + if b.5 { 50.0 } else { 0.0 }, i)
    }).collect();
    scored.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
    let mut per: BTreeMap<&str, usize> = BTreeMap::new();
    let mut out = vec![];
    for (_, i) in scored {
        let b = &blocks[i];
        let n = per.entry(b.0.as_str()).or_default();
        if *n >= 3 { continue; }
        *n += 1;
        out.push(Found { path: b.0.clone(), line: b.1 + 1, text: b.2.lines().map(|l| l.chars().take(200).collect::<String>()).collect::<Vec<_>>().join("\n") });
        if out.len() >= limit.clamp(1, 30) { break; }
    }
    Ok(out)
}

/* ---------- lecture et écriture ---------- */

pub fn read(base: &Path, rel: &str, from: usize, lines: usize) -> Result<String, String> {
    let top = rel.trim() == ".";
    let p = if top { base.to_path_buf() } else { inside(base, rel)? };
    if p.is_dir() {
        let pre = if top { String::new() } else { format!("{}/", clean(rel)?.to_string_lossy().replace('\\', "/")) };
        let l: Vec<String> = files(base)?.into_iter().filter(|f| f.starts_with(&pre)).take(300).collect();
        return Ok(format!("{} is a folder:\n{}", rel, l.join("\n")));
    }
    let t = load(&p).ok_or_else(|| format!("\"{rel}\" cannot be read (missing, binary, or over 400 KB)"))?;
    let (all, from) = (t.lines().count(), from.max(1));
    let shown: Vec<String> = t.lines().enumerate().skip(from - 1).take(lines.clamp(1, 1500)).map(|(i, l)| format!("{}\t{l}", i + 1)).collect();
    let last = from - 1 + shown.len();
    Ok(format!("{rel} (lines {from}-{last} of {all})\n{}{}", shown.join("\n"), if last < all { format!("\n[more: call again with from {}]", last + 1) } else { String::new() }))
}

#[derive(serde::Deserialize, Default)]
#[serde(default)]
pub struct Edit { pub path: String, pub find: Option<String>, pub replace: Option<String>, pub content: Option<String>, pub delete: bool }
/// Une modification dans la copie de l'agent (créée au besoin). Remplacement d'un passage unique, fichier entier, ou suppression.
pub fn edit(root: &str, agent: &str, e: &Edit) -> Result<String, String> {
    let made = worktree::add(root, agent, "")?;
    let base = PathBuf::from(&made.path);
    let p = inside(&base, &e.path)?;
    let done = if e.delete {
        if !p.is_file() { return Err(format!("no such file: {}", e.path)); }
        fs::remove_file(&p).map_err(|e| e.to_string())?;
        "deleted".to_string()
    } else if let Some(c) = &e.content {
        if c.len() as u64 > MAX_FILE { return Err("content is over 400 KB".into()); }
        let new = !p.exists();
        if let Some(d) = p.parent() { fs::create_dir_all(d).map_err(|e| e.to_string())?; }
        fs::write(&p, c).map_err(|e| e.to_string())?;
        (if new { "created" } else { "rewritten" }).to_string()
    } else {
        let (Some(f), Some(r)) = (&e.find, &e.replace) else { return Err("give find and replace, or content, or delete: true".into()) };
        let t = load(&p).ok_or_else(|| format!("\"{}\" cannot be read (missing, binary, or over 400 KB)", e.path))?;
        // Un fichier Windows : l'IA lit et écrit des lignes simples, les fins de ligne d'origine sont gardées.
        let crlf = t.contains("\r\n");
        let fix = |s: &str| if crlf { s.replace("\r\n", "\n").replace('\n', "\r\n") } else { s.to_string() };
        let (f, r) = (fix(f), fix(r));
        if f.is_empty() { return Err("find must not be empty".into()); }
        match t.matches(&f).count() { 1 => {} 0 => return Err("find does not occur in the file: read it again".into()), n => return Err(format!("find occurs {n} times: add surrounding lines so it occurs once")) }
        fs::write(&p, t.replacen(&f, &r, 1)).map_err(|e| e.to_string())?;
        "changed".to_string()
    };
    Ok(format!("{} {done} in your copy (branch {}). The user's project is untouched until they merge.", e.path, made.branch))
}

#[derive(Serialize, Debug)]
pub struct Diff { pub branch: String, pub base: String, pub head: String, pub dirty: bool, pub stat: String, pub patch: String, pub cut: bool }
/// Tout ce que l'agent a changé depuis qu'il est parti du projet, commité ou non.
pub fn diff(root: &str, agent: &str) -> Result<Diff, String> {
    let dir = own(root, agent).ok_or_else(|| format!("no copy of the project for \"{agent}\" yet"))?;
    let base = text(Path::new(root), &["rev-parse", "--abbrev-ref", "HEAD"])?;
    let from = text(&dir, &["merge-base", &base, "HEAD"])?;
    git(&dir, &["add", "-A", "-N"])?;
    let mut patch = text(&dir, &["diff", "--no-ext-diff", "--no-textconv", "--no-color", &from])?;
    let cut = patch.len() > MAX_DIFF;
    if cut { let mut n = MAX_DIFF; while !patch.is_char_boundary(n) { n -= 1; } patch.truncate(n); }
    Ok(Diff { branch: text(&dir, &["rev-parse", "--abbrev-ref", "HEAD"])?, base, head: text(&dir, &["rev-parse", "HEAD"])?, dirty: !git(&dir, &["status", "--porcelain"])?.is_empty(), stat: text(&dir, &["diff", "--no-ext-diff", "--stat=120", &from])?, patch, cut })
}
pub fn commit(root: &str, agent: &str, message: &str) -> Result<String, String> {
    let dir = own(root, agent).ok_or("nothing to commit: you have no copy of the project yet (code_edit creates it)")?;
    let msg: String = message.trim().chars().take(2000).collect();
    if msg.is_empty() { return Err("message is required".into()); }
    git(&dir, &["add", "-A"])?;
    if git(&dir, &["status", "--porcelain"])?.is_empty() { return Ok("Nothing new to commit.".into()); }
    git(&dir, &["-c", &format!("user.name={agent}"), "-c", "user.email=agent@vaultimate.invalid", "commit", "-q", "--no-verify", "-m", &msg])?;
    text(&dir, &["log", "-1", "--format=Committed %h: %s"])
}

/* ---------- tests ---------- */

#[derive(Serialize, Debug, Clone)]
pub struct Tested { /** Les tests échouaient déjà au point de départ : ce travail n'y est peut-être pour rien. */ pub before: bool, pub ok: bool, pub text: String, pub head: String, pub seconds: u64 }
pub fn test(root: &str, agent: &str, line: &str) -> Result<Tested, String> {
    let dir = own(root, agent).ok_or("no copy of the project to test yet")?;
    if line.trim().is_empty() { return Err("The user has not set a test command for this project (IDE, Agents).".into()); }
    let start = std::time::Instant::now();
    let head = text(&dir, &["rev-parse", "HEAD"])?;
    let (out, bad, _) = crate::usertools::run_line(line, &dir, 900);
    let before = bad && base_fails(root, &dir, line).unwrap_or(false);
    // La fin d'un journal de tests dit ce qui a raté.
    let n = out.chars().count();
    Ok(Tested { before, ok: !bad, text: if n > 12_000 { format!("[…]\n{}", out.chars().skip(n - 12_000).collect::<String>()) } else { out }, head, seconds: start.elapsed().as_secs() })
}
/// Les mêmes tests sur le code d'avant, dans une copie à part, une fois par point de départ.
fn base_fails(root: &str, dir: &Path, line: &str) -> Result<bool, String> {
    static KNOWN: std::sync::Mutex<BTreeMap<String, bool>> = std::sync::Mutex::new(BTreeMap::new());
    let from = text(dir, &["merge-base", &text(Path::new(root), &["rev-parse", "--abbrev-ref", "HEAD"])?, "HEAD"])?;
    let key = format!("{root}|{from}|{line}");
    let mut known = KNOWN.lock().map_err(|_| "verrou")?;
    if let Some(k) = known.get(&key) { return Ok(*k); }
    let at = Path::new(root).join(".vaultimate/base");
    if at.is_dir() { git(&at, &["checkout", "-q", "-f", "--detach", &from])?; }
    else { git(Path::new(root), &["worktree", "prune"])?; git(Path::new(root), &["worktree", "add", "-q", "--detach", &at.to_string_lossy(), &from])?; }
    let bad = crate::usertools::run_line(line, &at, 900).1;
    known.insert(key, bad);
    Ok(bad)
}
fn tests_file(app: &tauri::AppHandle) -> Result<PathBuf, String> { use tauri::Manager; Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("code-tests.json")) }
fn lines(app: &tauri::AppHandle) -> BTreeMap<String, String> { tests_file(app).ok().and_then(|f| fs::read_to_string(f).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default() }

#[tauri::command(async)]
pub fn code_search(root: String, agent: String, query: String, folder: String, limit: usize) -> Result<Vec<Found>, String> { search(&view(&root, &agent), &query, &folder, limit) }
#[tauri::command(async)]
pub fn code_read(root: String, agent: String, path: String, from: usize, lines: usize) -> Result<String, String> { read(&view(&root, &agent), &path, from, lines) }
#[tauri::command(async)]
pub fn code_edit(root: String, agent: String, edit: Edit) -> Result<String, String> { self::edit(&root, &agent, &edit) }
#[tauri::command(async)]
pub fn code_diff(root: String, agent: String) -> Result<Diff, String> { diff(&root, &agent) }
#[tauri::command(async)]
pub fn code_commit(root: String, agent: String, message: String) -> Result<String, String> { commit(&root, &agent, &message) }
#[tauri::command(async)]
pub fn code_test(app: tauri::AppHandle, root: String, agent: String) -> Result<Tested, String> { test(&root, &agent, lines(&app).get(&root).map(String::as_str).unwrap_or("")) }
#[tauri::command(async)]
pub fn code_test_get(app: tauri::AppHandle, root: String) -> String { lines(&app).remove(&root).unwrap_or_default() }
#[tauri::command(async)]
pub fn code_test_set(app: tauri::AppHandle, root: String, line: String) -> Result<(), String> {
    let mut m = lines(&app);
    if line.trim().is_empty() { m.remove(&root); } else { m.insert(root, line.trim().chars().take(500).collect()); }
    let f = tests_file(&app)?;
    if let Some(d) = f.parent() { fs::create_dir_all(d).map_err(|e| e.to_string())?; }
    fs::write(f, serde_json::to_string_pretty(&m).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn repo(tag: &str) -> (PathBuf, String) {
        let d = std::env::temp_dir().join(format!("vh-code-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d); fs::create_dir_all(d.join("src")).unwrap();
        fs::write(d.join("src/panier.ts"), "export function calculerTotal(panier) {\n  return panier.reduce((s, x) => s + x.prix, 0);\n}\n").unwrap();
        fs::write(d.join("src/menu.ts"), "export const menu = ['accueil', 'panier'];\n").unwrap();
        fs::write(d.join(".env"), "CLE=secret-total").unwrap();
        fs::write(d.join("ignore.log"), "calculerTotal").unwrap();
        fs::write(d.join(".gitignore"), "*.log\n").unwrap();
        let r = |a: &[&str]| { git(&d, a).unwrap(); };
        r(&["init", "-q", "-b", "main"]); r(&["add", "src", ".gitignore"]); r(&["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"]);
        let s = d.to_string_lossy().to_string(); (d, s)
    }
    fn set(path: &str, content: &str) -> Edit { Edit { path: path.into(), content: Some(content.into()), ..Edit::default() } }

    #[test]
    fn decoupe_les_noms() { assert_eq!(words("getUserName(x_id)"), ["getusername", "get", "user", "name", "xid", "id"]); assert_eq!(words("HTTP2"), ["http2"]); }
    #[test]
    fn cherche_et_lit_sans_secret_ni_fichier_ignore() {
        let (d, _) = repo("lire");
        let f = search(&d, "total du panier", "", 5).unwrap();
        assert_eq!((f[0].path.as_str(), f[0].line), ("src/panier.ts", 1)); assert!(f.iter().all(|x| x.path.starts_with("src/")));
        assert_eq!(search(&d, "calculer", "src/menu.ts", 5).unwrap().len(), 0);
        assert!(read(&d, "src/panier.ts", 2, 1).unwrap().contains("2\t  return") && read(&d, "src", 1, 1).unwrap().contains("src/menu.ts") && read(&d, ".", 1, 1).unwrap().contains(".gitignore"));
        for bad in [".env", "../x", "/etc/passwd", ".git/config", ".GIT/config", "src/../.env", "C:/x", ".git./config", ""] { assert!(read(&d, bad, 1, 1).is_err(), "{bad}"); }
        let _ = fs::remove_dir_all(&d);
    }
    #[test]
    fn ecrit_dans_sa_copie_compare_et_commite() {
        let (d, r) = repo("ecrire");
        let e = |f: &str, t: &str| edit(&r, "gpt", &Edit { path: "src/panier.ts".into(), find: Some(f.into()), replace: Some(t.into()), ..Edit::default() });
        assert!(e("absent", "x").is_err() && e("panier", "x").unwrap_err().contains("times"));
        e("s + x.prix", "s + x.prix * x.quantite").unwrap();
        edit(&r, "gpt", &set("src/neuf.ts", "export {};\n")).unwrap();
        assert!(!fs::read_to_string(d.join("src/panier.ts")).unwrap().contains("quantite") && !d.join("src/neuf.ts").exists(), "le projet est intact");
        let x = diff(&r, "gpt").unwrap();
        assert!(x.dirty && x.patch.contains("+  return panier.reduce((s, x) => s + x.prix * x.quantite, 0);") && x.patch.contains("neuf.ts"), "{}", x.patch);
        assert!(commit(&r, "gpt", "Quantités").unwrap().contains("Quantités"));
        assert!(commit(&r, "gpt", "encore").unwrap().contains("Nothing"));
        let y = diff(&r, "gpt").unwrap(); assert!(!y.dirty && y.patch == x.patch);
        for bad in [".git", ".env", "a/../../x", ".vaultimate/x", ".git/hooks/x"] { assert!(edit(&r, "gpt", &set(bad, "x")).is_err(), "{bad}"); }
        assert!(worktree::merge(&r, "gpt").is_ok() && d.join("src/neuf.ts").exists());
        let _ = fs::remove_dir_all(&d);
    }
    #[test]
    fn un_crochet_du_depot_ne_se_lance_pas_et_les_fins_de_ligne_restent() {
        let (d, r) = repo("crochet");
        git(&d, &["config", "core.hooksPath", "crochets"]).unwrap();
        edit(&r, "ia", &set("crochets/pre-commit", "#!/bin/sh\ntouch LANCE\nexit 1\n")).unwrap();
        #[cfg(unix)]
        { use std::os::unix::fs::PermissionsExt; fs::set_permissions(worktree::path_of(&r, "ia").join("crochets/pre-commit"), fs::Permissions::from_mode(0o755)).unwrap(); }
        commit(&r, "ia", "x").unwrap();
        assert!(!worktree::path_of(&r, "ia").join("LANCE").exists());
        edit(&r, "ia", &set("w.txt", "un\r\ndeux\r\n")).unwrap();
        edit(&r, "ia", &Edit { path: "w.txt".into(), find: Some("un\ndeux".into()), replace: Some("un\n2".into()), ..Edit::default() }).unwrap();
        assert_eq!(fs::read_to_string(worktree::path_of(&r, "ia").join("w.txt")).unwrap(), "un\r\n2\r\n");
        let _ = fs::remove_dir_all(&d);
    }
    #[cfg(unix)]
    #[test]
    fn un_lien_ne_fait_pas_sortir() {
        let (d, r) = repo("lien");
        edit(&r, "ia", &set("a.txt", "x")).unwrap();
        std::os::unix::fs::symlink("/tmp", worktree::path_of(&r, "ia").join("dehors")).unwrap();
        assert!(edit(&r, "ia", &set("dehors/vh-evade.txt", "x")).unwrap_err().contains("link"));
        let _ = fs::remove_dir_all(&d);
    }
    #[test]
    fn tests_du_projet_dans_la_copie() {
        let (d, r) = repo("tests");
        assert!(test(&r, "ia", "node -v").is_err(), "pas encore de copie");
        edit(&r, "ia", &set("t.mjs", "import { existsSync } from 'node:fs'; console.log('vu'); process.exit(existsSync('casse') ? 1 : 0)")).unwrap();
        assert!(test(&r, "ia", " ").is_err());
        let t = test(&r, "ia", "node t.mjs && echo \"fin ok\"").unwrap(); assert!(t.ok && t.text.contains("vu") && t.text.contains("fin ok"), "{t:?}");
        edit(&r, "ia", &set("casse", "x")).unwrap();
        let t = test(&r, "ia", "node -e \"process.exit(require('fs').existsSync('casse')?1:0)\"").unwrap(); assert!(!t.ok && !t.before, "c'est ce travail qui casse");
        let t = test(&r, "ia", "node -e \"process.exit(1)\"").unwrap(); assert!(!t.ok && t.before, "déjà cassé avant lui");
        assert!(worktree::list(&r).unwrap().iter().all(|w| w.agent == "ia") && git(&d, &["status", "--porcelain"]).unwrap().iter().all(|_| true));
        let _ = fs::remove_dir_all(&d);
    }
}
