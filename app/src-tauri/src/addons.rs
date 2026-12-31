//! Ajouts du Studio : outils (avec code) et packs de données (bruitages, musiques, voix, polices, éléments, modèles)
//! que les IA PROPOSENT et que l'humain INSTALLE. Rien n'est téléchargé ni exécuté sans cette validation.
//!
//! Circuit :
//! 1. une IA décrit l'ajout (`addon.json` : source, licence, fichiers avec adresse HTTPS, SHA-256 et taille) → proposition
//!    rangée dans `packs/propositions/<id>.json` ; rien d'autre n'est écrit ;
//! 2. l'humain lit la fiche (source, licence, taille, empreintes, dossiers accessibles) et clique « Installer » →
//!    téléchargement HTTPS, vérification de la taille et du SHA-256 de chaque fichier, rangement dans la structure,
//!    reçu `packs/installes/<id>/recu.json` ;
//! 3. un OUTIL installé est lancé par `tool_run` : dossier de travail = le Studio, chemins passés seulement sous la forme
//!    `studio:<chemin relatif>` et limités aux dossiers déclarés dans `access`, délai maximal, sortie bornée, journal.
//!
//! Limite assumée : Windows n'offre pas ici de bac à sable système. La frontière de sécurité est la validation humaine
//! de l'installation (on voit la source, la licence et l'empreinte de chaque fichier) ; `tool_run` ne fait que restreindre
//! ce qu'on transmet à l'outil.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

pub const KINDS: &[&str] = &["outil", "bruitage", "musique", "voix", "police", "element", "modele"];
const MAX_FILES: usize = 400;
const MAX_TOTAL: u64 = 6 * 1024 * 1024 * 1024; // 6 Go : un modèle de voix ou de transcription peut peser lourd
const MAX_OUT: usize = 24_000;
/// Extensions refusées dans un pack de DONNÉES (seul un « outil » peut contenir du code).
const CODE_EXT: &[&str] = &["exe", "dll", "bat", "cmd", "ps1", "psm1", "sh", "bash", "py", "pyw", "js", "mjs", "cjs", "vbs", "jar", "msi", "com", "scr", "so", "dylib", "app", "lnk", "reg"];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct License { pub id: String, #[serde(default)] pub url: String, #[serde(default)] pub attribution: String }
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Source { pub url: String, #[serde(default)] pub author: String }
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct AddonFile { pub path: String, #[serde(default)] pub url: String, pub sha256: String, pub bytes: u64 }
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Run { pub cmd: String, #[serde(default)] pub args: Vec<String>, #[serde(default)] pub timeout: Option<u64> }
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Access { #[serde(default)] pub read: Vec<String>, #[serde(default)] pub write: Vec<String> }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Manifest {
    pub v: u32,
    pub id: String,
    pub name: String,
    pub version: String,
    pub kind: String,
    #[serde(default)] pub description: String,
    pub license: License,
    pub source: Source,
    pub files: Vec<AddonFile>,
    #[serde(default)] pub run: Option<Run>,
    #[serde(default)] pub access: Access,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Proposal { pub manifest: Manifest, pub by: String, pub at: u64 }
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Receipt { pub manifest: Manifest, pub proposed_by: String, pub installed_at: u64, pub dest: String, pub verified: bool }

fn now() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

fn slug_ok(s: &str, max: usize) -> bool { !s.is_empty() && s.len() <= max && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') && !s.starts_with('-') }
fn rel_ok(p: &str) -> bool {
    !p.is_empty() && p.len() <= 200 && !p.starts_with('/') && !p.contains('\\') && !p.contains(':')
        && p.split('/').all(|s| !s.is_empty() && s != "." && s != ".." && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_')))
}
fn ext_of(p: &str) -> String { p.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default() }
fn host_of(url: &str) -> &str { url.trim_start_matches("https://").split(['/', '?', '#']).next().unwrap_or("") }

/// Dossier de destination d'un ajout installé, relatif au Studio.
pub fn dest_of(m: &Manifest) -> String {
    let base = match m.kind.as_str() { "outil" => "outils", "bruitage" => "sons/bruitages", "musique" => "sons/musiques", "voix" => "voix", "police" => "polices", "element" => "elements", _ => "modeles" };
    format!("{base}/{}", m.id)
}

/// Toutes les erreurs d'un manifeste, d'un coup. `local` : import depuis un dossier (pas d'adresse requise).
pub fn validate(m: &Manifest, local: bool) -> Vec<String> {
    let mut e = vec![];
    if m.v != 1 { e.push("v doit valoir 1".into()); }
    if !slug_ok(&m.id, 60) { e.push("id : minuscules, chiffres et tirets (60 caractères au plus)".into()); }
    if m.name.trim().is_empty() || m.name.len() > 80 { e.push("name : obligatoire, 80 caractères au plus".into()); }
    if m.version.is_empty() || m.version.len() > 20 || !m.version.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-') { e.push("version : par exemple 1.0.0".into()); }
    if !KINDS.contains(&m.kind.as_str()) { e.push(format!("kind : un parmi {}", KINDS.join(", "))); }
    if m.description.len() > 2000 { e.push("description : 2000 caractères au plus".into()); }
    if m.license.id.trim().is_empty() { e.push("license.id obligatoire (ex. CC0-1.0, OFL-1.1, Apache-2.0, MIT, CC-BY-4.0) : sans licence, rien n'est installé".into()); }
    if !m.source.url.starts_with("https://") || host_of(&m.source.url).is_empty() { e.push("source.url : adresse https:// de la page d'origine".into()); }
    if m.files.is_empty() || m.files.len() > MAX_FILES { e.push(format!("files : de 1 à {MAX_FILES} fichiers")); }
    let mut total: u64 = 0;
    let mut seen = std::collections::HashSet::new();
    for (i, f) in m.files.iter().enumerate() {
        if !rel_ok(&f.path) { e.push(format!("files[{i}].path « {} » : chemin relatif simple (lettres, chiffres, . - _ et /)", f.path)); }
        if !seen.insert(f.path.to_ascii_lowercase()) { e.push(format!("files[{i}].path en double : {}", f.path)); }
        if !local && (!f.url.starts_with("https://") || host_of(&f.url).is_empty()) { e.push(format!("files[{i}].url : adresse https:// obligatoire")); }
        if f.sha256.len() != 64 || !f.sha256.chars().all(|c| c.is_ascii_hexdigit()) { e.push(format!("files[{i}].sha256 : 64 caractères hexadécimaux")); }
        if f.bytes == 0 { e.push(format!("files[{i}].bytes : taille exacte en octets")); }
        total = total.saturating_add(f.bytes);
        if m.kind != "outil" && CODE_EXT.contains(&ext_of(&f.path).as_str()) { e.push(format!("files[{i}] « {} » : du code n'est accepté que dans un ajout de type outil", f.path)); }
    }
    if total > MAX_TOTAL { e.push(format!("taille totale {} Mo : plafond {} Mo", total / 1_000_000, MAX_TOTAL / 1_000_000)); }
    let dirs_ok = |v: &Vec<String>| v.iter().all(|d| crate::studiofs::DIRS.contains(&d.trim_end_matches('/')));
    if !dirs_ok(&m.access.read) || !dirs_ok(&m.access.write) { e.push(format!("access : dossiers du Studio seulement ({})", crate::studiofs::DIRS.join(", "))); }
    match (&m.kind[..], &m.run) {
        ("outil", None) => e.push("run.cmd obligatoire pour un outil (le fichier à lancer, parmi files)".into()),
        ("outil", Some(r)) => {
            if !m.files.iter().any(|f| f.path == r.cmd) { e.push("run.cmd doit être un des fichiers de files".into()); }
            if r.args.len() > 40 || r.args.iter().any(|a| a.len() > 200) { e.push("run.args : 40 arguments de 200 caractères au plus".into()); }
            if r.timeout.map(|t| t == 0 || t > 3600).unwrap_or(false) { e.push("run.timeout : de 1 à 3600 secondes".into()); }
        }
        (_, Some(_)) => e.push("run n'existe que pour un outil".into()),
        _ => {}
    }
    e
}

fn props_dir(root: &Path) -> PathBuf { root.join("packs").join("propositions") }
fn inst_dir(root: &Path) -> PathBuf { root.join("packs").join("installes") }
fn aside_dir(root: &Path) -> PathBuf { root.join(".vaultimate").join("ajouts-retires") }

fn read_json<T: for<'de> Deserialize<'de>>(p: &Path) -> Option<T> { fs::read_to_string(p).ok().and_then(|t| serde_json::from_str(&t).ok()) }
fn list_json<T: for<'de> Deserialize<'de>>(dir: &Path, name: Option<&str>) -> Vec<T> {
    let Ok(rd) = fs::read_dir(dir) else { return vec![] };
    let mut paths: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
    paths.sort();
    paths.into_iter().filter_map(|p| match name { Some(n) => read_json(&p.join(n)), None => if p.extension().map(|x| x == "json").unwrap_or(false) { read_json(&p) } else { None } }).collect()
}

pub fn installed(root: &Path) -> Vec<Receipt> { list_json(&inst_dir(root), Some("recu.json")) }
pub fn proposals(root: &Path) -> Vec<Proposal> { list_json(&props_dir(root), None) }
pub fn receipt(root: &Path, id: &str) -> Option<Receipt> { if !slug_ok(id, 60) { return None; } read_json(&inst_dir(root).join(id).join("recu.json")) }

/// L'IA propose un ajout. Écrit seulement `packs/propositions/<id>.json`.
pub fn propose(root: &Path, manifest_json: &str, by: &str) -> Result<String, String> {
    let m: Manifest = serde_json::from_str(manifest_json).map_err(|e| format!("Manifeste illisible : {e}"))?;
    let errs = validate(&m, false);
    if !errs.is_empty() { return Err(format!("Manifeste refusé :\n- {}", errs.join("\n- "))); }
    if let Some(r) = receipt(root, &m.id) { if r.manifest.version == m.version { return Err(format!("« {} » {} est déjà installé.", m.name, m.version)); } }
    let dir = props_dir(root);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let p = Proposal { manifest: m.clone(), by: by.chars().take(40).collect(), at: now() };
    fs::write(dir.join(format!("{}.json", m.id)), serde_json::to_string_pretty(&p).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let total: u64 = m.files.iter().map(|f| f.bytes).sum();
    Ok(format!("Proposal \"{}\" {} ({}) recorded: {} file(s), {:.1} MB, license {}, source {}. Nothing was downloaded: the human reviews it in the Studio (Outils tab) and installs it or not.", m.name, m.version, m.kind, m.files.len(), total as f64 / 1e6, m.license.id, host_of(&m.source.url)))
}

fn sha_hex(bytes: &[u8]) -> String { let mut h = Sha256::new(); h.update(bytes); h.finalize().iter().map(|b| format!("{b:02x}")).collect() }

/// Télécharge un fichier en HTTPS, en refusant toute réponse plus grande que la taille annoncée.
fn fetch(url: &str, expect: u64) -> Result<Vec<u8>, String> {
    if !url.starts_with("https://") { return Err(format!("adresse refusée (https seulement) : {url}")); }
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(20)).timeout(Duration::from_secs(1800)).redirects(5).build();
    let resp = agent.get(url).set("User-Agent", "Vaultimate").call().map_err(|e| format!("téléchargement impossible ({}) : {}", host_of(url), e.to_string().chars().take(160).collect::<String>()))?;
    let mut buf = Vec::with_capacity(expect.min(64 * 1024 * 1024) as usize);
    resp.into_reader().take(expect + 1).read_to_end(&mut buf).map_err(|e| e.to_string())?;
    Ok(buf)
}

/// Écrit les fichiers vérifiés dans `dest` (dossier neuf), puis le reçu. `get` fournit le contenu de chaque fichier.
fn place(root: &Path, m: &Manifest, by: &str, get: &dyn Fn(&AddonFile) -> Result<Vec<u8>, String>) -> Result<Receipt, String> {
    let dest_rel = dest_of(m);
    let tmp = root.join("packs").join(format!(".tmp-{}-{}", m.id, now()));
    fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let res = (|| -> Result<(), String> {
        for f in &m.files {
            let bytes = get(f)?;
            if bytes.len() as u64 != f.bytes { return Err(format!("{} : taille {} octets, {} annoncés : refusé", f.path, bytes.len(), f.bytes)); }
            let got = sha_hex(&bytes);
            if !got.eq_ignore_ascii_case(&f.sha256) { return Err(format!("{} : empreinte SHA-256 différente de celle annoncée : refusé", f.path)); }
            let p = tmp.join(&f.path);
            if let Some(d) = p.parent() { fs::create_dir_all(d).map_err(|e| e.to_string())?; }
            fs::File::create(&p).and_then(|mut w| w.write_all(&bytes)).map_err(|e| e.to_string())?;
        }
        Ok(())
    })();
    if let Err(e) = res { let _ = fs::remove_dir_all(&tmp); return Err(e); }
    let dest = root.join(&dest_rel);
    if dest.exists() { fs::create_dir_all(aside_dir(root)).map_err(|e| e.to_string())?; fs::rename(&dest, aside_dir(root).join(format!("{}-{}", m.id, now()))).map_err(|e| e.to_string())?; }
    if let Some(d) = dest.parent() { fs::create_dir_all(d).map_err(|e| e.to_string())?; }
    fs::rename(&tmp, &dest).map_err(|e| e.to_string())?;
    let r = Receipt { manifest: m.clone(), proposed_by: by.into(), installed_at: now(), dest: dest_rel, verified: true };
    let rd = inst_dir(root).join(&m.id);
    fs::create_dir_all(&rd).map_err(|e| e.to_string())?;
    fs::write(rd.join("recu.json"), serde_json::to_string_pretty(&r).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(props_dir(root).join(format!("{}.json", m.id)));
    Ok(r)
}

/// Empreinte d'un manifeste : l'accord porte sur ce que l'écran montrait, pas sur ce que l'IA a pu écrire entre-temps.
pub fn seal_of(m: &Manifest) -> String { sha_hex(serde_json::to_string(m).unwrap_or_default().as_bytes()) }

/// Installe une proposition (action HUMAINE : la fenêtre seule appelle cette commande). `seen` : l'empreinte affichée.
pub fn install(root: &Path, id: &str, seen: &str) -> Result<Receipt, String> {
    if !slug_ok(id, 60) { return Err("id refusé".into()); }
    let p: Proposal = read_json(&props_dir(root).join(format!("{id}.json"))).ok_or("Proposition introuvable.")?;
    if p.manifest.id != id || seal_of(&p.manifest) != seen { return Err("La proposition a changé depuis l'affichage : relis-la avant d'installer.".into()); }
    let errs = validate(&p.manifest, false);
    if !errs.is_empty() { return Err(format!("Manifeste refusé :\n- {}", errs.join("\n- "))); }
    place(root, &p.manifest, &p.by, &|f| fetch(&f.url, f.bytes))
}

/// Importe un ajout depuis un dossier local choisi par l'humain (`addon.json` + fichiers), sans réseau.
pub fn import_local(root: &Path, folder: &Path) -> Result<Receipt, String> {
    let m: Manifest = read_json(&folder.join("addon.json")).ok_or("addon.json introuvable ou illisible dans ce dossier.")?;
    let errs = validate(&m, true);
    if !errs.is_empty() { return Err(format!("Manifeste refusé :\n- {}", errs.join("\n- "))); }
    place(root, &m, "Vous (import local)", &|f| fs::read(folder.join(&f.path)).map_err(|e| format!("{} : {e}", f.path)))
}

/// Retire un ajout installé ou refuse une proposition (action HUMAINE). Rien n'est effacé : tout part dans `.vaultimate/ajouts-retires`.
pub fn remove(root: &Path, id: &str) -> Result<String, String> {
    if !slug_ok(id, 60) { return Err("id refusé".into()); }
    let aside = aside_dir(root);
    fs::create_dir_all(&aside).map_err(|e| e.to_string())?;
    let stamp = now();
    let mut done = vec![];
    let prop = props_dir(root).join(format!("{id}.json"));
    if prop.is_file() { fs::rename(&prop, aside.join(format!("proposition-{id}-{stamp}.json"))).map_err(|e| e.to_string())?; done.push("proposition refusée"); }
    if let Some(r) = receipt(root, id) {
        let dest = root.join(&r.dest);
        if dest.exists() { fs::rename(&dest, aside.join(format!("{id}-{stamp}"))).map_err(|e| e.to_string())?; }
        fs::rename(inst_dir(root).join(id), aside.join(format!("recu-{id}-{stamp}"))).map_err(|e| e.to_string())?;
        done.push("ajout retiré");
    }
    if done.is_empty() { return Err("Rien à retirer pour cet id.".into()); }
    Ok(format!("{} (mis de côté dans .vaultimate/ajouts-retires).", done.join(", ")))
}

/* ---------- exécution d'un outil installé ---------- */
#[derive(Serialize, Debug)]
pub struct RunResult { pub code: Option<i32>, pub timed_out: bool, pub stdout: String, pub stderr: String, pub seconds: f64 }

/// Résout `studio:<rel>` en chemin absolu, seulement sous un dossier autorisé par `allowed`. Le fichier peut ne pas exister (sortie).
pub fn resolve_arg(root: &Path, rel: &str, allowed: &[String]) -> Result<PathBuf, String> {
    if !rel_ok(rel) { return Err(format!("chemin refusé : {rel}")); }
    if !allowed.iter().any(|d| { let d = d.trim_end_matches('/'); rel == d || rel.starts_with(&format!("{d}/")) }) { return Err(format!("« {rel} » est hors des dossiers que cet outil peut toucher ({})", if allowed.is_empty() { "aucun".to_string() } else { allowed.join(", ") })); }
    let p = root.join(rel);
    let parent = p.parent().ok_or("chemin refusé")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let (real, base) = (parent.canonicalize().map_err(|e| e.to_string())?, root.canonicalize().map_err(|e| e.to_string())?);
    if !real.starts_with(&base) { return Err(format!("chemin refusé : {rel}")); }
    Ok(p)
}

/// Construit la ligne de commande : arguments fixes du manifeste, où `{args}` est remplacé par ceux de l'IA.
/// Un argument de l'IA est soit `studio:<chemin>` (résolu et limité), soit un texte sans séparateur de chemin.
pub fn build_args(root: &Path, m: &Manifest, given: &[String]) -> Result<Vec<String>, String> {
    if given.len() > 40 { return Err("40 arguments au plus".into()); }
    let allowed: Vec<String> = m.access.read.iter().chain(m.access.write.iter()).cloned().collect();
    let mut mine = vec![];
    for a in given {
        if let Some(rel) = a.strip_prefix("studio:") { mine.push(resolve_arg(root, rel, &allowed)?.display().to_string()); }
        else if a.len() > 400 || a.contains('/') || a.contains('\\') || a.contains("..") || a.contains(':') { return Err(format!("argument refusé « {a} » : passe les fichiers sous la forme studio:<chemin relatif>")); }
        else { mine.push(a.clone()); }
    }
    let run = m.run.as_ref().ok_or("cet ajout n'est pas un outil")?;
    let mut out = vec![];
    let mut used = false;
    for a in &run.args { if a == "{args}" { out.extend(mine.iter().cloned()); used = true; } else { out.push(a.clone()); } }
    if !used { out.extend(mine); }
    Ok(out)
}

fn clip(b: &[u8]) -> String { let s = String::from_utf8_lossy(b); if s.len() > MAX_OUT { format!("{}…[{} octets coupés]", &s[..s.char_indices().take_while(|(i, _)| *i < MAX_OUT).last().map(|(i, c)| i + c.len_utf8()).unwrap_or(0)], s.len() - MAX_OUT) } else { s.to_string() } }

pub fn run_tool(root: &Path, id: &str, given: &[String], timeout: Option<u64>) -> Result<RunResult, String> {
    let r = receipt(root, id).ok_or_else(|| format!("Outil « {id} » non installé. Propose-le (addon_propose) : l'humain l'installe."))?;
    if r.manifest.kind != "outil" { return Err(format!("« {id} » est un pack de données, pas un outil.")); }
    let run = r.manifest.run.clone().ok_or("outil sans run.cmd")?;
    let exe = root.join(&r.dest).join(&run.cmd);
    if !exe.is_file() { return Err("Le fichier de l'outil a disparu : réinstalle-le.".into()); }
    // Le code lancé est celui qui a été installé : un programme remplacé depuis ne part pas.
    for f in r.manifest.files.iter().filter(|f| f.path == run.cmd || CODE_EXT.contains(&ext_of(&f.path).as_str())) {
        let same = fs::read(root.join(&r.dest).join(&f.path)).map(|b| sha_hex(&b).eq_ignore_ascii_case(&f.sha256)).unwrap_or(false);
        if !same { return Err(format!("« {} » a changé depuis l'installation : réinstalle l'outil.", f.path)); }
    }
    let args = build_args(root, &r.manifest, given)?;
    let limit = Duration::from_secs(timeout.or(run.timeout).unwrap_or(600).clamp(1, 3600));
    let t0 = Instant::now();
    let mut c = crate::studio::cmd(&exe.display().to_string());
    c.args(&args).current_dir(root).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    let mut child = c.spawn().map_err(|e| format!("Lancement impossible : {e}"))?;
    let (mut so, mut se) = (child.stdout.take(), child.stderr.take());
    let ho = std::thread::spawn(move || { let mut b = vec![]; if let Some(s) = so.as_mut() { let _ = s.take(4 * 1024 * 1024).read_to_end(&mut b); } b });
    let he = std::thread::spawn(move || { let mut b = vec![]; if let Some(s) = se.as_mut() { let _ = s.take(4 * 1024 * 1024).read_to_end(&mut b); } b });
    let mut timed_out = false;
    let code = loop {
        if let Some(st) = child.try_wait().map_err(|e| e.to_string())? { break st.code(); }
        if t0.elapsed() > limit { let _ = child.kill(); let _ = child.wait(); timed_out = true; break None; }
        std::thread::sleep(Duration::from_millis(50));
    };
    Ok(RunResult { code, timed_out, stdout: clip(&ho.join().unwrap_or_default()), stderr: clip(&he.join().unwrap_or_default()), seconds: t0.elapsed().as_secs_f64() })
}

/* ---------- texte pour l'IA ---------- */
pub fn list_text(root: &Path) -> String {
    let (inst, props) = (installed(root), proposals(root));
    let mut o = vec![];
    o.push(format!("INSTALLED ({}):", inst.len()));
    for k in KINDS {
        let of: Vec<&Receipt> = inst.iter().filter(|r| r.manifest.kind == *k).collect();
        if of.is_empty() { continue; }
        o.push(format!("  [{k}]"));
        for r in of {
            let m = &r.manifest;
            let how = if m.kind == "outil" { format!(" — run with tool_run {{id:\"{}\"}}; may touch: read {:?}, write {:?}", m.id, m.access.read, m.access.write) } else { format!(" — files in {}/", r.dest) };
            o.push(format!("  - {} \"{}\" {} ({}){how}", m.id, m.name, m.version, m.license.id));
        }
    }
    o.push(format!("PROPOSED, waiting for the human ({}):", props.len()));
    for p in &props { o.push(format!("  - {} \"{}\" {} ({}) by {}", p.manifest.id, p.manifest.name, p.manifest.version, p.manifest.kind, p.by)); }
    o.push("To add something: addon_propose with a manifest (v:1, id, name, version, kind, license, source, files[{path,url,sha256,bytes}], run and access for an outil). Only the human installs.".into());
    o.join("\n")
}

/* ---------- commandes ---------- */
fn root_of(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let d = crate::studiofs::resolve(app)?;
    crate::studiofs::init(&d.display().to_string())?;
    Ok(d)
}

#[tauri::command(async)]
pub fn addon_list(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let r = root_of(&app)?;
    Ok(serde_json::json!({ "installed": installed(&r), "proposals": proposals(&r).iter().map(|p| serde_json::json!({ "manifest": p.manifest, "by": p.by, "at": p.at, "hash": seal_of(&p.manifest) })).collect::<Vec<_>>(), "text": list_text(&r) }))
}
#[tauri::command(async)]
pub fn addon_propose(app: tauri::AppHandle, manifest: String, by: String) -> Result<String, String> { propose(&root_of(&app)?, &manifest, &by) }
/// Humain seulement (la fenêtre n'expose pas cette commande aux agents).
#[tauri::command(async)]
pub fn addon_install(app: tauri::AppHandle, id: String, hash: String) -> Result<Receipt, String> { install(&root_of(&app)?, &id, &hash) }
/// Humain seulement.
#[tauri::command(async)]
pub fn addon_import_local(app: tauri::AppHandle, folder: String) -> Result<Receipt, String> { import_local(&root_of(&app)?, Path::new(&folder)) }
/// Humain seulement.
#[tauri::command(async)]
pub fn addon_remove(app: tauri::AppHandle, id: String) -> Result<String, String> { remove(&root_of(&app)?, &id) }
#[tauri::command(async)]
pub fn addon_run(app: tauri::AppHandle, id: String, args: Vec<String>, timeout: Option<u64>) -> Result<RunResult, String> { run_tool(&root_of(&app)?, &id, &args, timeout) }

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("vh-addons-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        crate::studiofs::init(&d.display().to_string()).unwrap();
        d
    }
    fn pack(kind: &str, files: Vec<(&str, &[u8])>) -> Manifest {
        Manifest { v: 1, id: "son-pluie".into(), name: "Pluie douce".into(), version: "1.0.0".into(), kind: kind.into(), description: String::new(),
            license: License { id: "CC0-1.0".into(), ..Default::default() }, source: Source { url: "https://exemple.org/pluie".into(), author: "x".into() },
            files: files.into_iter().map(|(p, b)| AddonFile { path: p.into(), url: format!("https://exemple.org/{p}"), sha256: sha_hex(b), bytes: b.len() as u64 }).collect(), run: None, access: Access::default() }
    }

    #[test]
    fn le_manifeste_est_valide_champ_par_champ() {
        let ok = pack("bruitage", vec![("pluie.wav", b"RIFF")]);
        assert!(validate(&ok, false).is_empty(), "{:?}", validate(&ok, false));
        let mut bad = ok.clone();
        bad.id = "Pluie !".into(); bad.license.id.clear(); bad.source.url = "http://x".into(); bad.files[0].path = "../x.wav".into(); bad.files[0].url = "http://x".into(); bad.files[0].sha256 = "abc".into();
        let e = validate(&bad, false);
        assert!(e.len() >= 6, "{e:?}");
        let mut code = ok.clone(); code.files[0].path = "pluie.exe".into();
        assert!(validate(&code, false).iter().any(|x| x.contains("code")), "pas de code dans un pack de données");
        let mut outil = pack("outil", vec![("bin/t.exe", b"MZ")]);
        assert!(validate(&outil, false).iter().any(|x| x.contains("run.cmd")));
        outil.run = Some(Run { cmd: "bin/t.exe".into(), args: vec!["{args}".into()], timeout: Some(60) });
        outil.access = Access { read: vec!["rush".into()], write: vec!["sons/voix".into()] };
        assert!(validate(&outil, false).is_empty(), "{:?}", validate(&outil, false));
        outil.access.write = vec!["C:/Windows".into()];
        assert!(!validate(&outil, false).is_empty(), "accès hors du Studio refusé");
    }

    #[test]
    fn proposer_n_ecrit_que_la_proposition_et_l_humain_installe_verifie() {
        let d = tmp("a");
        let m = pack("bruitage", vec![("pluie.wav", b"RIFFpluie"), ("LICENSE.txt", b"CC0")]);
        let txt = propose(&d, &serde_json::to_string(&m).unwrap(), "claude").unwrap();
        assert!(txt.contains("Nothing was downloaded"));
        assert_eq!(proposals(&d).len(), 1);
        assert!(!d.join("sons/bruitages/son-pluie").exists(), "rien d'installé par une proposition");
        // Installation : on simule le téléchargement avec le bon contenu, puis avec un contenu falsifié.
        let files: std::collections::HashMap<String, Vec<u8>> = [("pluie.wav".to_string(), b"RIFFpluie".to_vec()), ("LICENSE.txt".to_string(), b"CC0".to_vec())].into();
        let r = place(&d, &m, "claude", &|f| Ok(files[&f.path].clone())).unwrap();
        assert_eq!(r.dest, "sons/bruitages/son-pluie");
        assert_eq!(fs::read(d.join("sons/bruitages/son-pluie/pluie.wav")).unwrap(), b"RIFFpluie");
        assert!(proposals(&d).is_empty(), "la proposition devient un reçu");
        assert_eq!(installed(&d).len(), 1);
        let err = place(&d, &m, "claude", &|f| Ok(if f.path == "pluie.wav" { b"RIFFpirat".to_vec() } else { files[&f.path].clone() })).unwrap_err();
        assert!(err.contains("SHA-256"), "{err}");
        assert!(d.join("sons/bruitages/son-pluie/pluie.wav").is_file(), "un échec ne casse pas l'installation existante");
        assert!(propose(&d, &serde_json::to_string(&m).unwrap(), "claude").unwrap_err().contains("déjà installé"));
        let msg = remove(&d, "son-pluie").unwrap();
        assert!(msg.contains("retiré"));
        assert!(!d.join("sons/bruitages/son-pluie").exists() && installed(&d).is_empty());
        assert!(fs::read_dir(d.join(".vaultimate/ajouts-retires")).unwrap().count() >= 2, "rien n'est effacé, tout est mis de côté");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn une_proposition_modifiee_apres_l_affichage_n_est_pas_installee() {
        let d = tmp("echange");
        let mut m = pack("bruitage", vec![("pluie.wav", b"RIFF")]);
        propose(&d, &serde_json::to_string(&m).unwrap(), "claude").unwrap();
        let seen = seal_of(&proposals(&d)[0].manifest);
        m.files[0].url = "https://ailleurs.example/pluie.wav".into();
        propose(&d, &serde_json::to_string(&m).unwrap(), "claude").unwrap();
        assert!(install(&d, "son-pluie", &seen).unwrap_err().contains("a changé"));
        assert!(installed(&d).is_empty());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn un_outil_modifie_apres_l_installation_ne_part_pas() {
        let d = tmp("modifie");
        let mut m = pack("outil", vec![("t.exe", b"MZ")]);
        m.run = Some(Run { cmd: "t.exe".into(), args: vec![], timeout: None });
        let r = place(&d, &m, "claude", &|_| Ok(b"MZ".to_vec())).unwrap();
        fs::write(d.join(&r.dest).join("t.exe"), b"MZpirate").unwrap();
        assert!(run_tool(&d, "son-pluie", &[], None).unwrap_err().contains("a changé"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn import_local_et_taille_verifiee() {
        let d = tmp("b");
        let src = std::env::temp_dir().join(format!("vh-addons-src-{}", std::process::id()));
        let _ = fs::remove_dir_all(&src); fs::create_dir_all(&src).unwrap();
        fs::write(src.join("inter.woff2"), b"wOF2data").unwrap();
        let mut m = pack("police", vec![("inter.woff2", b"wOF2data")]);
        m.id = "police-inter".into();
        for f in &mut m.files { f.url.clear(); }
        fs::write(src.join("addon.json"), serde_json::to_string(&m).unwrap()).unwrap();
        let r = import_local(&d, &src).unwrap();
        assert_eq!(r.dest, "polices/police-inter");
        assert!(d.join("polices/police-inter/inter.woff2").is_file());
        fs::write(src.join("inter.woff2"), b"wOF2dataXX").unwrap();
        assert!(import_local(&d, &src).unwrap_err().contains("taille"));
        let _ = fs::remove_dir_all(&d); let _ = fs::remove_dir_all(&src);
    }

    #[test]
    fn les_arguments_d_un_outil_restent_dans_ses_dossiers() {
        let d = tmp("c");
        let mut m = pack("outil", vec![("t.exe", b"MZ")]);
        m.run = Some(Run { cmd: "t.exe".into(), args: vec!["--in".into(), "{args}".into(), "--quiet".into()], timeout: None });
        m.access = Access { read: vec!["rush".into()], write: vec!["sons/voix".into()] };
        let a = build_args(&d, &m, &["studio:rush/clip.mp4".into(), "studio:sons/voix/out.wav".into(), "fr".into()]).unwrap();
        assert_eq!(a.len(), 5);
        assert_eq!(a[0], "--in"); assert_eq!(a[4], "--quiet"); assert_eq!(a[3], "fr");
        assert!(a[1].ends_with("clip.mp4") && Path::new(&a[1]).is_absolute());
        assert!(build_args(&d, &m, &["studio:exports/x.mp4".into()]).unwrap_err().contains("hors des dossiers"));
        assert!(build_args(&d, &m, &["studio:../x".into()]).is_err());
        assert!(build_args(&d, &m, &["C:\\Windows\\system32".into()]).is_err());
        assert!(build_args(&d, &m, &["../../etc".into()]).is_err());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn un_outil_installe_se_lance_dans_le_studio_avec_delai() {
        let d = tmp("e");
        // Un « outil » de test : l'interpréteur de commandes du système, appelé par un petit script installé comme outil.
        #[cfg(target_os = "windows")] let (name, body): (&str, &[u8]) = ("echo.cmd", b"@echo off\r\necho bonjour %1\r\n");
        #[cfg(not(target_os = "windows"))] let (name, body): (&str, &[u8]) = ("echo.sh", b"#!/bin/sh\necho bonjour $1\n");
        let mut m = pack("outil", vec![(name, body)]);
        m.id = "echo".into();
        m.run = Some(Run { cmd: name.into(), args: vec!["{args}".into()], timeout: Some(20) });
        place(&d, &m, "claude", &|_| Ok(body.to_vec())).unwrap();
        #[cfg(not(target_os = "windows"))] { use std::os::unix::fs::PermissionsExt; fs::set_permissions(d.join("outils/echo/echo.sh"), fs::Permissions::from_mode(0o755)).unwrap(); }
        let r = run_tool(&d, "echo", &["studio".into()], None).unwrap();
        assert_eq!(r.code, Some(0), "{r:?}");
        assert!(r.stdout.contains("bonjour studio"), "{r:?}");
        assert!(run_tool(&d, "inconnu", &[], None).unwrap_err().contains("non installé"));
        assert!(list_text(&d).contains("tool_run"));
        let _ = fs::remove_dir_all(&d);
    }
}
