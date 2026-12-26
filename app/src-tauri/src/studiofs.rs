//! Dossier du studio : UN seul par machine, INTERNE à l'application (données locales de l'app, `…/studio`), indépendant des espaces ouverts.
//! L'humain n'a pas à le gérer et ne peut pas le déplacer : l'app le crée, le vérifie, et reprend celui qu'elle a déjà initialisé.
//! Structure, liste des médias, import, vérification en lecture seule,
//! journal d'activité des IA et lecture dans la fenêtre. Les chemins relatifs sont relatifs à ce dossier (`rush/clip.mp4`).
//! Rien n'est jamais déplacé, renommé ni supprimé ici.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

pub(crate) const MEDIA: &[&str] = &["mp4", "mov", "mkv", "webm", "avi", "m4v", "mp3", "wav", "flac", "m4a", "aac", "ogg", "png", "jpg", "jpeg", "webp", "glb", "gltf", "obj", "stl", "fbx"];
/// Structure codée du Studio (version `STRUCTURE`). L'app crée ce qui manque ; rien d'autre n'est imposé.
pub const DIRS: &[&str] = &[
    "films",           // films (montages) et leurs versions
    "rush",            // vidéos et images brutes importées
    "sons", "sons/bruitages", "sons/musiques", "sons/voix",
    "voix",            // modèles de voix installés (données)
    "polices",         // woff2 / ttf + licences
    "elements",        // éléments de la bibliothèque
    "modeles",         // films modèles
    "marque",          // logos, DA
    "outils",          // outils installés (validés par l'humain)
    "packs",           // packs de données installés ou proposés
    "exports",         // vidéos finales
    "affiches",        // projets d'affiches et leurs exports
    "rendus",          // vues, écoutes et planches produites pour l'IA (jetables)
];
pub const STRUCTURE: u32 = 1;
/// Dossiers que le Studio accepte en plus de `DIRS` : ceux de l'ancien schéma, gardés lisibles après une reprise.
const KNOWN: &[&str] = &["projets", "medias", "scripts"];
const SKIP: &[&str] = &["node_modules", "target"];
/// On garde au plus ce nombre d'entrées en mémoire ; au-delà on continue de COMPTER (jusqu'à `MAX_COUNT`) pour le dire honnêtement.
const MAX_STORED: usize = 20_000;
const MAX_COUNT: usize = 500_000;
/// Garde-fou contre une arborescence absurde (les liens symboliques sont de toute façon ignorés).
const MAX_DEPTH: usize = 40;
const JOURNAL: &str = "journal.jsonl";
const JOURNAL_MAX: u64 = 8 * 1024 * 1024;

pub(crate) fn is_media(name: &str) -> bool {
    name.rsplit_once('.').map(|(_, e)| MEDIA.contains(&e.to_ascii_lowercase().as_str())).unwrap_or(false)
}

/* ---------- le dossier du Studio : fixe, ni choisi ni déplacé ---------- */
/// L'emplacement du Studio : interne à l'application.
fn default_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_local_data_dir().ok().map(|d| d.join("studio"))
}

/// Un dossier acceptable pour le Studio : absolu, sans `..`, ni un fichier ni une racine de disque.
pub fn check_choice(p: &Path) -> Result<(), String> {
    if !p.is_absolute() { return Err("Le dossier du Studio doit être un chemin complet.".into()); }
    if p.components().any(|c| matches!(c, std::path::Component::ParentDir)) { return Err("Chemin refusé (« .. »).".into()); }
    if p.parent().is_none() { return Err("Choisis un dossier, pas la racine d'un disque.".into()); }
    if p.exists() && !p.is_dir() { return Err("Ce chemin est un fichier, pas un dossier.".into()); }
    Ok(())
}

/// Le dossier du Studio de cette machine.
pub fn resolve(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    default_dir(app).ok_or_else(|| "Dossier de données de l'application introuvable".to_string())
}

#[derive(Serialize, Debug, PartialEq)]
pub struct StudioInfo {
    pub dir: String,
    pub exists: bool,
    /// Ancien schéma `Studio/Studio` : le sous-dossier est lu comme le reste, jamais déplacé.
    pub nested: Option<String>,
    /// Version de structure écrite dans `studio.json` (0 si le dossier n'est pas encore initialisé).
    pub structure: u32,
}

/// Présence d'un `Studio/` DANS le dossier du Studio (reste de l'ancien schéma `racine/Studio`).
pub fn nested(dir: &Path) -> Option<String> {
    let n = dir.join("Studio");
    (n.is_dir() && DIRS.iter().chain(KNOWN.iter()).any(|d| n.join(d).is_dir())).then(|| n.display().to_string())
}

/// Version de structure lue dans `studio.json` (0 si absent ou illisible).
pub fn structure_of(dir: &Path) -> u32 {
    fs::read_to_string(dir.join("studio.json")).ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()).and_then(|v| v.get("structure").and_then(|x| x.as_u64())).map(|n| n as u32).unwrap_or(0)
}

pub fn info(dir: &Path) -> StudioInfo {
    StudioInfo { dir: dir.display().to_string(), exists: dir.is_dir(), nested: nested(dir), structure: structure_of(dir) }
}

#[tauri::command(async)]
pub fn studio_dir_get(app: tauri::AppHandle) -> Result<StudioInfo, String> {
    let dir = resolve(&app)?;
    // Créé et structuré dès qu'on le demande ; un Studio déjà initialisé est repris tel quel.
    init(&dir.display().to_string())?;
    Ok(info(&dir))
}

/// Ouvre le dossier du Studio dans l'explorateur du système (action humaine).
#[tauri::command(async)]
pub fn studio_reveal(app: tauri::AppHandle) -> Result<(), String> {
    let dir = resolve(&app)?;
    init(&dir.display().to_string())?;
    #[cfg(target_os = "windows")] let prog = "explorer";
    #[cfg(target_os = "macos")] let prog = "open";
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))] let prog = "xdg-open";
    std::process::Command::new(prog).arg(&dir).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Crée les sous-dossiers du Studio qui manquent. Ne touche à rien d'existant.
pub fn init(dir: &str) -> Result<(), String> {
    let studio = Path::new(dir);
    check_choice(studio)?;
    for d in DIRS {
        fs::create_dir_all(studio.join(d)).map_err(|e| e.to_string())?;
    }
    let meta = studio.join("studio.json");
    if structure_of(studio) < STRUCTURE {
        let v = serde_json::json!({ "structure": STRUCTURE, "app": "Vaultimate" });
        fs::write(&meta, serde_json::to_string_pretty(&v).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    }
    let consignes = studio.join(CONSIGNES);
    if !consignes.exists() {
        fs::write(&consignes, CONSIGNES_HEAD).map_err(|e| e.to_string())?;
    }
    let readme = studio.join("LISEZMOI.md");
    if !readme.exists() {
        let text = "# Studio de Vaultimate\n\nDossier géré par l'application : ne le range pas à la main.\n\n- `films/` : montages et versions\n- `rush/` : vidéos et images brutes\n- `sons/` : `bruitages/`, `musiques/`, `voix/`\n- `voix/` : modèles de voix installés\n- `polices/` : polices et licences\n- `elements/` : bibliothèque d'éléments\n- `modeles/` : films modèles\n- `marque/` : logos et DA\n- `outils/` : outils installés (validés par toi)\n- `packs/` : packs de données\n- `exports/` : vidéos finales\n- `affiches/` : affiches et leurs exports\n- `rendus/` : vues et écoutes produites pour l'IA\n";
        fs::write(readme, text).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/* ---------- consignes permanentes ---------- */
/// Consignes du Studio : ce que l'humain demande une fois pour toutes (ton, interdits, marque…), lu par les IA avant chaque création.
pub const CONSIGNES: &str = "consignes.md";
const CONSIGNES_HEAD: &str = "# Consignes du Studio\n\nCe que les IA doivent toujours respecter quand elles créent une vidéo ou une affiche. Dis-le à ton IA dans le chat : elle l'écrit ici.\n\n";
const CONSIGNES_MAX: usize = 20_000;

/// Texte des consignes, sans l'en-tête par défaut (vide si rien n'a été écrit).
pub fn consignes_of(dir: &Path) -> String {
    let t = fs::read_to_string(dir.join(CONSIGNES)).unwrap_or_default();
    t.strip_prefix(CONSIGNES_HEAD).unwrap_or(&t).trim().to_string()
}
pub fn consignes_write(dir: &Path, text: &str, append: bool) -> Result<String, String> {
    let body = if append { let cur = consignes_of(dir); if cur.is_empty() { text.trim().to_string() } else { format!("{cur}\n{}", text.trim()) } } else { text.trim().to_string() };
    if body.len() > CONSIGNES_MAX { return Err(format!("Consignes trop longues ({} caractères, {CONSIGNES_MAX} au plus) : résume.", body.len())); }
    let p = dir.join(CONSIGNES);
    let tmp = dir.join(".consignes.md.tmp");
    fs::write(&tmp, format!("{CONSIGNES_HEAD}{body}\n")).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &p).map_err(|e| e.to_string())?;
    Ok(body)
}
#[tauri::command(async)]
pub fn studio_consignes_get(app: tauri::AppHandle) -> Result<String, String> {
    let d = resolve(&app)?;
    init(&d.display().to_string())?;
    Ok(consignes_of(&d))
}
#[tauri::command(async)]
pub fn studio_consignes_set(app: tauri::AppHandle, text: String, append: bool) -> Result<String, String> {
    let d = resolve(&app)?;
    init(&d.display().to_string())?;
    consignes_write(&d, &text, append)
}
/// Ouvre les consignes dans l'éditeur de texte du système (action humaine).
#[tauri::command(async)]
pub fn studio_consignes_open(app: tauri::AppHandle) -> Result<(), String> {
    let d = resolve(&app)?;
    init(&d.display().to_string())?;
    let p = d.join(CONSIGNES);
    #[cfg(target_os = "windows")] let r = std::process::Command::new("cmd").args(["/C", "start", "", &p.display().to_string()]).spawn();
    #[cfg(target_os = "macos")] let r = std::process::Command::new("open").arg(&p).spawn();
    #[cfg(all(unix, not(target_os = "macos")))] let r = std::process::Command::new("xdg-open").arg(&p).spawn();
    r.map(|_| ()).map_err(|e| e.to_string())
}

/* ---------- liste des médias ---------- */
#[derive(Serialize)]
pub struct MediaFile { path: String, size: u64 }
#[derive(Serialize)]
pub struct FolderCount { dir: String, count: usize }
/// La liste complète n'est jamais coupée en silence : `total` dit combien il y en a vraiment.
#[derive(Serialize)]
pub struct MediaList {
    files: Vec<MediaFile>,
    /// Nombre réel de médias trouvés (au moins ce nombre si `capped`).
    total: usize,
    /// Vrai si `files` ne contient pas tout (plafond mémoire).
    truncated: bool,
    /// Vrai si même le comptage a été arrêté (arborescence énorme).
    capped: bool,
    /// Nombre de médias par dossier de premier niveau (`.` = à la racine).
    folders: Vec<FolderCount>,
}

#[derive(Default)]
struct Acc { files: Vec<MediaFile>, total: usize, folders: BTreeMap<String, usize>, capped: bool }

fn walk(base: &Path, dir: &Path, depth: usize, acc: &mut Acc) {
    if depth > MAX_DEPTH { return; }
    let Ok(entries) = fs::read_dir(dir) else { return };
    let mut list: Vec<_> = entries.flatten().collect();
    list.sort_by_key(|e| e.file_name());
    for e in list {
        if acc.total >= MAX_COUNT { acc.capped = true; return; }
        let name = e.file_name().to_string_lossy().to_string();
        let Ok(kind) = e.file_type() else { continue };
        if name.starts_with('.') || kind.is_symlink() { continue; }
        if kind.is_dir() {
            if !SKIP.contains(&name.as_str()) { walk(base, &e.path(), depth + 1, acc); }
        } else if is_media(&name) {
            if let Ok(rel) = e.path().strip_prefix(base) {
                let rel = rel.to_string_lossy().replace('\\', "/");
                acc.total += 1;
                let top = rel.split_once('/').map(|(t, _)| t.to_string()).unwrap_or_else(|| ".".to_string());
                *acc.folders.entry(top).or_insert(0) += 1;
                if acc.files.len() < MAX_STORED { acc.files.push(MediaFile { path: rel, size: e.metadata().map(|m| m.len()).unwrap_or(0) }); }
            }
        }
    }
}

/// Tous les médias du Studio, à toute profondeur (sans plafond de niveaux), `rendus/` et `sons/` compris.
pub fn files(dir: &str) -> Result<MediaList, String> {
    let base = Path::new(dir).canonicalize().map_err(|e| e.to_string())?;
    let mut acc = Acc::default();
    walk(&base, &base, 0, &mut acc);
    let truncated = acc.total > acc.files.len();
    Ok(MediaList { files: acc.files, total: acc.total, truncated, capped: acc.capped, folders: acc.folders.into_iter().map(|(dir, count)| FolderCount { dir, count }).collect() })
}

pub(crate) fn free(dir: &Path, name: &str) -> PathBuf {
    let (stem, ext) = name.rsplit_once('.').unwrap_or((name, ""));
    let mut p = dir.join(name);
    let mut n = 2;
    while p.exists() { p = dir.join(format!("{stem}-{n}.{ext}")); n += 1; }
    p
}

/// Copie un fichier choisi par l'utilisateur dans `rush/` (vidéos, images) ou `sons/` (audio), sans rien écraser.
pub fn import_one(dir: &str, from: &Path) -> Result<String, String> {
    init(dir)?;
    let name = from.file_name().and_then(|n| n.to_str()).ok_or("nom illisible")?.replace([':', '\\', '/'], "-");
    if !is_media(&name) || name.starts_with('.') { return Err(format!("Type de fichier non pris en charge : {name}")); }
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let sub = if matches!(ext.as_str(), "mp3" | "wav" | "flac" | "m4a" | "aac" | "ogg") { "sons" } else { "rush" };
    let base = Path::new(dir).canonicalize().map_err(|e| e.to_string())?;
    let target_dir = base.join(sub);
    if !target_dir.canonicalize().map_err(|e| e.to_string())?.starts_with(&base) { return Err("dossier refusé".into()); }
    let target = free(&target_dir, &name);
    fs::copy(from, &target).map_err(|e| e.to_string())?;
    Ok(target.strip_prefix(&base).unwrap_or(&target).to_string_lossy().replace('\\', "/"))
}

/* ---------- vérification de la structure (lecture seule) ---------- */
#[derive(Serialize, Debug, Default)]
pub struct LegacyStore { pub dir: String, pub films: usize }
#[derive(Serialize, Debug, Default)]
pub struct CheckReport {
    pub dir: String,
    pub exists: bool,
    /// Sous-dossiers standard absents (l'app les crée à l'ouverture ; ici rien n'est créé).
    pub missing: Vec<String>,
    /// `Studio/Studio` : lu comme le reste, à ranger par l'humain.
    pub nested: Option<String>,
    /// Autres magasins de films qui pointent vers ce même dossier physique (non fusionnés).
    pub legacy_stores: Vec<LegacyStore>,
    pub films: usize,
    pub media_total: usize,
    /// Éléments du premier niveau que le Studio ne connaît pas.
    pub unknown_top: Vec<String>,
    /// Médias dont le nom n'est pas normalisé (minuscules, sans accent ni espace) : 50 au plus.
    pub unnormalized: Vec<String>,
    pub unnormalized_total: usize,
    /// Même nom et même taille à deux endroits : 20 groupes au plus.
    pub duplicates: Vec<Vec<String>>,
    pub ok: bool,
}

fn normalized(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '-' | '_'))
}

fn count_films(store: &Path) -> usize {
    fs::read_dir(store).map(|rd| rd.flatten().filter(|e| { let n = e.file_name().to_string_lossy().to_string(); n.starts_with("film-") && n.ends_with(".json") }).count()).unwrap_or(0)
}

/// Compare le dossier à la structure attendue. Ne crée, ne déplace et ne supprime RIEN.
pub fn check_dir(dir: &Path) -> CheckReport {
    let mut r = CheckReport { dir: dir.display().to_string(), exists: dir.is_dir(), ..Default::default() };
    if !r.exists { return r; }
    r.missing = DIRS.iter().filter(|d| !dir.join(d).is_dir()).map(|d| d.to_string()).collect();
    r.nested = nested(dir);
    r.films = count_films(&dir.join(".vaultimate").join("store"));
    // Le dossier parent peut être lui-même un ancien « espace » avec son propre magasin de films.
    if let Some(parent) = dir.parent() {
        let n = count_films(&parent.join(".vaultimate").join("store"));
        if n > 0 { r.legacy_stores.push(LegacyStore { dir: parent.join(".vaultimate").join("store").display().to_string(), films: n }); }
    }
    if let Some(n) = &r.nested {
        let f = count_films(&Path::new(n).join(".vaultimate").join("store"));
        if f > 0 { r.legacy_stores.push(LegacyStore { dir: Path::new(n).join(".vaultimate").join("store").display().to_string(), films: f }); }
    }
    if let Ok(rd) = fs::read_dir(dir) {
        let mut tops: Vec<String> = rd.flatten().map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| !n.starts_with('.') && n != "LISEZMOI.md" && n != "studio.json" && n != CONSIGNES && n != "Studio" && !DIRS.contains(&n.as_str()) && !KNOWN.contains(&n.as_str())).collect();
        tops.sort(); tops.truncate(50); r.unknown_top = tops;
    }
    if let Ok(list) = files(&dir.display().to_string()) {
        r.media_total = list.total;
        let mut seen: BTreeMap<(String, u64), Vec<String>> = BTreeMap::new();
        for f in &list.files {
            let name = f.path.rsplit('/').next().unwrap_or(&f.path);
            if !normalized(name) { r.unnormalized_total += 1; if r.unnormalized.len() < 50 { r.unnormalized.push(f.path.clone()); } }
            if f.size > 0 { seen.entry((name.to_string(), f.size)).or_default().push(f.path.clone()); }
        }
        r.duplicates = seen.into_values().filter(|v| v.len() > 1).take(20).collect();
    }
    r.ok = r.missing.is_empty() && r.nested.is_none() && r.legacy_stores.is_empty() && r.unknown_top.is_empty() && r.unnormalized_total == 0 && r.duplicates.is_empty();
    r
}

/// Texte lisible du rapport (pour l'IA et pour la fenêtre).
pub fn check_text(r: &CheckReport) -> String {
    let mut o = vec![format!("Studio folder: {}", r.dir)];
    if !r.exists { o.push("The folder does not exist yet: the app creates it when the Studio is opened.".into()); return o.join("\n"); }
    o.push(format!("{} film(s) in its store, {} media file(s) found at any depth.", r.films, r.media_total));
    if !r.missing.is_empty() { o.push(format!("Missing standard folders (created by the app on opening): {}", r.missing.join(", "))); }
    if let Some(n) = &r.nested { o.push(format!("Old nested layout found: {n}. It is read like the rest, nothing was moved. Only the human can tidy it.")); }
    for s in &r.legacy_stores { o.push(format!("Another film store points at the same disk area: {} ({} film(s)). Not merged: ask the human.", s.dir, s.films)); }
    if !r.unknown_top.is_empty() { o.push(format!("Top-level items outside the structure: {}", r.unknown_top.join(", "))); }
    if r.unnormalized_total > 0 { o.push(format!("{} media file(s) with a non-normalized name (lowercase, no accent or space), e.g. {}", r.unnormalized_total, r.unnormalized.iter().take(5).cloned().collect::<Vec<_>>().join(", "))); }
    for g in r.duplicates.iter().take(5) { o.push(format!("Same name and size in several places: {}", g.join(" | "))); }
    o.push(if r.ok { "Structure OK.".into() } else { "Report only: nothing was changed.".into() });
    o.join("\n")
}

#[tauri::command(async)]
pub fn studio_check(app: tauri::AppHandle) -> Result<String, String> {
    let dir = resolve(&app)?;
    Ok(check_text(&check_dir(&dir)))
}

#[tauri::command(async)]
pub fn studio_check_report(app: tauri::AppHandle) -> Result<CheckReport, String> {
    Ok(check_dir(&resolve(&app)?))
}

/* ---------- journal d'activité des IA : .vaultimate/journal.jsonl, une ligne JSON par appel ---------- */
fn journal_path(dir: &Path) -> PathBuf { dir.join(".vaultimate").join(JOURNAL) }

/// Ajoute une ligne. Au-delà de 8 Mo l'ancien journal est mis de côté sous un autre nom (jamais effacé).
pub fn journal_append(dir: &Path, line: &str) -> Result<(), String> {
    if line.len() > 4000 || line.contains('\n') { return Err("ligne de journal refusée".into()); }
    if serde_json::from_str::<serde_json::Value>(line).map(|v| !v.is_object()).unwrap_or(true) { return Err("la ligne doit être un objet JSON".into()); }
    let p = journal_path(dir);
    fs::create_dir_all(p.parent().ok_or("dossier")?).map_err(|e| e.to_string())?;
    if p.metadata().map(|m| m.len()).unwrap_or(0) > JOURNAL_MAX {
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        fs::rename(&p, p.with_file_name(format!("journal-{stamp}.jsonl"))).map_err(|e| e.to_string())?;
    }
    use std::io::Write;
    let mut f = fs::OpenOptions::new().create(true).append(true).open(&p).map_err(|e| e.to_string())?;
    f.write_all(format!("{line}\n").as_bytes()).map_err(|e| e.to_string())
}

/// Les `limit` dernières lignes (1000 au plus), la plus récente d'abord.
pub fn journal_tail(dir: &Path, limit: usize) -> Vec<String> {
    let Ok(text) = fs::read_to_string(journal_path(dir)) else { return vec![] };
    text.lines().rev().filter(|l| !l.trim().is_empty()).take(limit.clamp(1, 1000)).map(|l| l.to_string()).collect()
}

#[tauri::command]
pub fn studio_journal_append(app: tauri::AppHandle, line: String) -> Result<(), String> {
    journal_append(&resolve(&app)?, &line)
}

#[tauri::command(async)]
pub fn studio_journal_read(app: tauri::AppHandle, limit: Option<usize>) -> Result<Vec<String>, String> {
    Ok(journal_tail(&resolve(&app)?, limit.unwrap_or(300)))
}

/* ---------- commandes de la fenêtre ---------- */
#[tauri::command(async)]
pub fn studio_init(root: String) -> Result<(), String> { init(&root) }

#[tauri::command(async)]
pub fn studio_files(root: String) -> Result<MediaList, String> { files(&root) }

/// Autorise la fenêtre à lire CE média et rend son chemin complet.
#[tauri::command]
pub fn studio_media_path(app: tauri::AppHandle, root: String, rel: String) -> Result<String, String> {
    let p = crate::studio::safe_join(&root, &rel)?;
    app.asset_protocol_scope().allow_file(&p).map_err(|e| e.to_string())?;
    Ok(p.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("vh-studio-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn cree_la_structure_et_importe_sans_ecraser() {
        let d = tmp("a");
        let root = d.to_string_lossy().to_string();
        init(&root).unwrap();
        for sub in DIRS { assert!(d.join(sub).is_dir()); }
        assert!(!d.join("Studio").exists(), "plus de Studio/Studio");
        let src = d.join("clip.mp4");
        fs::write(&src, b"x").unwrap();
        assert_eq!(import_one(&root, &src).unwrap(), "rush/clip.mp4");
        assert_eq!(import_one(&root, &src).unwrap(), "rush/clip-2.mp4");
        let wav = d.join("Voix Off.wav");
        fs::write(&wav, b"w").unwrap();
        assert_eq!(import_one(&root, &wav).unwrap(), "sons/Voix Off.wav");
        let found: Vec<String> = files(&root).unwrap().files.into_iter().map(|f| f.path).collect();
        assert_eq!(found, ["Voix Off.wav", "clip.mp4", "rush/clip-2.mp4", "rush/clip.mp4", "sons/Voix Off.wav"]);
        assert_eq!(structure_of(&d), STRUCTURE, "studio.json écrit");
        assert!(d.join("LISEZMOI.md").is_file());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn la_liste_descend_profond_dit_son_total_et_garde_rendus_et_sons() {
        let d = tmp("b");
        let deep = d.join("projets/a/v3/plans/studio/x");
        fs::create_dir_all(&deep).unwrap();
        fs::write(deep.join("0001.png"), b"p").unwrap();
        fs::create_dir_all(d.join("rendus")).unwrap();
        fs::write(d.join("rendus/v3.mp4"), b"m").unwrap();
        fs::create_dir_all(d.join("sons")).unwrap();
        fs::write(d.join("sons/voix.wav"), b"w").unwrap();
        fs::create_dir_all(d.join("node_modules/x")).unwrap();
        fs::write(d.join("node_modules/x/a.png"), b"n").unwrap();
        let l = files(&d.to_string_lossy()).unwrap();
        let paths: Vec<&str> = l.files.iter().map(|f| f.path.as_str()).collect();
        assert!(paths.contains(&"projets/a/v3/plans/studio/x/0001.png"), "plus de limite de profondeur : {paths:?}");
        assert!(paths.contains(&"rendus/v3.mp4") && paths.contains(&"sons/voix.wav"));
        assert!(!paths.iter().any(|p| p.starts_with("node_modules")));
        assert_eq!((l.total, l.truncated, l.capped), (3, false, false));
        let counts: Vec<(String, usize)> = l.folders.iter().map(|f| (f.dir.clone(), f.count)).collect();
        assert_eq!(counts, [("projets".to_string(), 1), ("rendus".to_string(), 1), ("sons".to_string(), 1)]);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn lit_aussi_l_ancien_studio_dans_studio_sans_rien_deplacer() {
        let d = tmp("c");
        fs::create_dir_all(d.join("Studio/medias")).unwrap();
        fs::write(d.join("Studio/medias/v3.mp4"), b"m").unwrap();
        fs::create_dir_all(d.join("medias")).unwrap();
        fs::write(d.join("medias/clip.mp4"), b"c").unwrap();
        let paths: Vec<String> = files(&d.to_string_lossy()).unwrap().files.into_iter().map(|f| f.path).collect();
        assert_eq!(paths, ["Studio/medias/v3.mp4", "medias/clip.mp4"]);
        assert_eq!(nested(&d), Some(d.join("Studio").display().to_string()));
        // L'ancien chemin d'un film (`Studio/medias/…`) se résout toujours.
        assert!(crate::studio::safe_join(&d.to_string_lossy(), "Studio/medias/v3.mp4").is_ok());
        // Ancien chemin relatif à un espace parent : repli sur le dossier du Studio.
        assert!(crate::studio::safe_join(&d.to_string_lossy(), "Studio/medias/clip.mp4").is_ok());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn choix_du_dossier() {
        let d = tmp("d");
        assert!(check_choice(&d).is_ok());
        assert!(check_choice(Path::new("relatif/dossier")).is_err());
        assert!(check_choice(&d.join("a").join("..").join("b")).is_err());
        let f = d.join("f.txt"); fs::write(&f, b"x").unwrap();
        assert!(check_choice(&f).is_err());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn la_verification_ne_change_rien_et_signale() {
        let d = tmp("e");
        fs::create_dir_all(d.join("Studio/medias")).unwrap();
        fs::create_dir_all(d.join("medias")).unwrap();
        fs::write(d.join("medias/Mon Clip.mp4"), b"abc").unwrap();
        fs::write(d.join("Studio/medias/Mon Clip.mp4"), b"abc").unwrap();
        fs::create_dir_all(d.join("divers")).unwrap();
        let before: Vec<String> = { let mut v: Vec<String> = fs::read_dir(&d).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect(); v.sort(); v };
        let r = check_dir(&d);
        let after: Vec<String> = { let mut v: Vec<String> = fs::read_dir(&d).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect(); v.sort(); v };
        assert_eq!(before, after, "lecture seule");
        assert!(!r.ok);
        assert!(r.nested.is_some());
        assert_eq!(r.missing.len(), DIRS.len(), "aucun dossier de la structure n'existe encore : {:?}", r.missing);
        assert_eq!(r.unknown_top, ["divers"]);
        assert_eq!(r.unnormalized_total, 2);
        assert_eq!(r.duplicates.len(), 1);
        assert!(check_text(&r).contains("nothing was changed"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn les_consignes_s_ecrivent_et_se_relisent() {
        let d = tmp("consignes");
        init(&d.display().to_string()).unwrap();
        assert_eq!(consignes_of(&d), "", "en-tête seul : rien à lire");
        consignes_write(&d, "- Pas de musique trop forte", false).unwrap();
        consignes_write(&d, "- Toujours le logo à la fin", true).unwrap();
        assert_eq!(consignes_of(&d), "- Pas de musique trop forte\n- Toujours le logo à la fin");
        assert!(fs::read_to_string(d.join(CONSIGNES)).unwrap().starts_with("# Consignes du Studio"));
        assert!(consignes_write(&d, &"x".repeat(CONSIGNES_MAX + 1), false).is_err());
        init(&d.display().to_string()).unwrap();
        assert!(consignes_of(&d).contains("logo"), "init n'écrase pas les consignes");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn le_journal_ajoute_et_relit_du_plus_recent_au_plus_ancien() {
        let d = tmp("f");
        assert!(journal_tail(&d, 10).is_empty());
        journal_append(&d, r#"{"n":1}"#).unwrap();
        journal_append(&d, r#"{"n":2}"#).unwrap();
        assert!(journal_append(&d, "pas du json").is_err());
        assert!(journal_append(&d, "[1]").is_err());
        assert!(journal_append(&d, "{\"a\":1}\n{\"b\":2}").is_err());
        assert_eq!(journal_tail(&d, 10), [r#"{"n":2}"#, r#"{"n":1}"#]);
        assert_eq!(journal_tail(&d, 1), [r#"{"n":2}"#]);
        assert!(d.join(".vaultimate/journal.jsonl").is_file());
        let _ = fs::remove_dir_all(&d);
    }
}
