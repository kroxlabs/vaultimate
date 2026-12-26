//! Pièces jointes des notes : les fichiers du vault qui ne sont pas des notes (images, PDF, vidéos, 3D, Office...).
//! Même règle que pour les notes : rien ne sort du vault, rien n'est écrasé, aucun dossier caché (.vaultimate, .git...).

use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::Manager;

const SKIP: [&str; 7] = [".obsidian", ".git", ".vaultimate", ".trash", "node_modules", ".claude", "target"];
const MAX_SAVE: usize = 100 * 1024 * 1024;
const MAX_READ: u64 = 64 * 1024 * 1024;
const MAX_LIST: usize = 20_000;
/// Jamais enregistrés ni lus : un fichier qui s'exécute ou qui peut lancer du script.
const BLOCKED: [&str; 28] = [
    "exe", "bat", "cmd", "com", "msi", "scr", "ps1", "psm1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "lnk", "dll", "sh", "jar", "reg", "hta", "cpl", "pif", "app", "command", "html", "htm", "xhtml", "url",
];
/// Les seuls types qu'on confie à l'application par défaut du système.
const OPENABLE: [&str; 38] = [
    "pdf", "png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "mp4", "mov", "webm", "mkv", "m4v", "mp3", "wav", "flac", "m4a", "ogg", "glb", "gltf", "obj", "fbx", "stl", "doc", "docx", "xls", "xlsx", "ppt", "pptx",
    "odt", "ods", "odp", "rtf", "csv", "txt", "zip", "pages", "key",
];
const RESERVED: [&str; 8] = ["con", "prn", "aux", "nul", "com1", "com2", "lpt1", "lpt2"];

#[derive(Serialize)]
pub struct AttachFile {
    path: String,
    size: u64,
}

fn ext_of(name: &str) -> String {
    name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default()
}

/// Découpe un chemin relatif du vault (« dossier/fichier.png ») en segments sûrs.
fn clean_rel(rel: &str) -> Result<Vec<&str>, String> {
    if rel.is_empty() || rel.contains('\\') || rel.starts_with('/') {
        return Err(format!("chemin refusé : {rel}"));
    }
    let segs: Vec<&str> = rel.split('/').collect();
    for s in &segs {
        let stem = s.split('.').next().unwrap_or("").to_ascii_lowercase();
        if s.is_empty() || *s == ".." || s.starts_with('.') || s.contains(':') || s.ends_with(' ') || s.ends_with('.') || SKIP.contains(s) || RESERVED.contains(&stem.as_str()) {
            return Err(format!("chemin refusé : {rel}"));
        }
    }
    let name = segs[segs.len() - 1];
    let e = ext_of(name);
    if e == "md" || BLOCKED.contains(&e.as_str()) {
        return Err(format!("type de fichier refusé : {name}"));
    }
    Ok(segs)
}

/// Fichier existant du vault, jamais hors du vault ni dans un dossier caché.
fn existing(root: &str, rel: &str) -> Result<PathBuf, String> {
    clean_rel(rel)?;
    let p = crate::safe(root, rel)?;
    if !p.is_file() {
        return Err(format!("fichier introuvable : {rel}"));
    }
    Ok(p)
}

/// Chemin réel d'un fichier joint (même garde que la lecture : dans le vault, pas caché, pas dangereux).
pub fn existing_path(root: &str, rel: &str) -> Result<PathBuf, String> { existing(root, rel) }

fn plain(p: &Path) -> PathBuf {
    let s = p.display().to_string();
    PathBuf::from(s.strip_prefix(r"\\?\").unwrap_or(&s))
}

fn walk(root: &Path, dir: &Path, out: &mut Vec<AttachFile>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        if out.len() >= MAX_LIST {
            return;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_symlink() || name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        if kind.is_dir() {
            if !SKIP.contains(&name.as_str()) {
                walk(root, &path, out);
            }
        } else {
            let e = ext_of(&name);
            if e == "md" || e.is_empty() || BLOCKED.contains(&e.as_str()) || name.ends_with(".vh-tmp") {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };
            let rel = path.strip_prefix(root).map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or(name);
            out.push(AttachFile { path: rel, size: meta.len() });
        }
    }
}

/// Lecture seule : les fichiers du vault qui ne sont pas des notes.
#[tauri::command(async)]
pub fn attach_list(root: String) -> Result<Vec<AttachFile>, String> {
    let base = Path::new(&root);
    if !base.is_dir() {
        return Err(format!("« {root} » n'est pas un dossier"));
    }
    let mut out = Vec::new();
    walk(base, base, &mut out);
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// Écrit un nouveau fichier dans le vault. Refuse d'écraser, de sortir du vault ou de passer par un lien symbolique.
pub fn save_bytes(root: &str, rel: &str, bytes: &[u8]) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("fichier vide".into());
    }
    if bytes.len() > MAX_SAVE {
        return Err(format!("fichier trop gros ({} Mo au plus)", MAX_SAVE / 1024 / 1024));
    }
    let segs = clean_rel(rel)?;
    let base = Path::new(root).canonicalize().map_err(|e| e.to_string())?;
    let mut dir = base.clone();
    for s in &segs[..segs.len() - 1] {
        dir.push(s);
        match fs::symlink_metadata(&dir) {
            Ok(m) if m.file_type().is_symlink() || !m.is_dir() => return Err(format!("dossier refusé : {rel}")),
            Ok(_) => {}
            Err(_) => fs::create_dir(&dir).map_err(|e| e.to_string())?,
        }
    }
    if !dir.canonicalize().map_err(|e| e.to_string())?.starts_with(&base) {
        return Err(format!("hors du vault : {rel}"));
    }
    let target = dir.join(segs[segs.len() - 1]);
    let mut f = fs::OpenOptions::new().write(true).create_new(true).open(&target).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists { format!("{rel} existe déjà : rien n'a été écrasé") } else { e.to_string() }
    })?;
    f.write_all(bytes).map_err(|e| e.to_string())?;
    Ok(rel.to_string())
}

fn pct_decode(s: &str) -> Result<String, String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let h = s.get(i + 1..i + 3).ok_or("en-tête illisible")?;
            out.push(u8::from_str_radix(h, 16).map_err(|_| "en-tête illisible")?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "en-tête illisible".to_string())
}

fn header(request: &tauri::ipc::Request<'_>, name: &str) -> Result<String, String> {
    let v = request.headers().get(name).and_then(|v| v.to_str().ok()).ok_or_else(|| format!("en-tête manquant : {name}"))?;
    pct_decode(v)
}

/// Octets bruts dans le corps, vault et chemin relatif dans les en-têtes `x-root` et `x-path` (encodés).
#[tauri::command(async)]
pub fn attach_save(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("fichier attendu".into()) };
    let root = header(&request, "x-root")?;
    let rel = header(&request, "x-path")?;
    save_bytes(&root, &rel, bytes)
}

/// Les octets d'une pièce jointe (64 Mo au plus) : pour les visionneuses qui ne passent pas par le protocole asset (3D).
#[tauri::command(async)]
pub fn attach_read(root: String, path: String) -> Result<tauri::ipc::Response, String> {
    let p = existing(&root, &path)?;
    let len = fs::metadata(&p).map_err(|e| e.to_string())?.len();
    if len > MAX_READ {
        return Err(format!("fichier trop gros pour l'aperçu ({} Mo au plus)", MAX_READ / 1024 / 1024));
    }
    let bytes = fs::read(&p).map_err(|e| e.to_string())?;
    // .gltf : le .bin et les textures qu'il cite (dans le vault) sont glissés dans le document, comme au Studio.
    let bytes = if ext_of(&path) == "gltf" {
        let (real, base) = (p.canonicalize().map_err(|e| e.to_string())?, Path::new(&root).canonicalize().map_err(|e| e.to_string())?);
        crate::gltf::inline(&bytes, real.parent().unwrap_or(&base), &base)?
    } else { bytes };
    Ok(tauri::ipc::Response::new(bytes))
}

/// Autorise la fenêtre à lire CE fichier (protocole asset) et rend son chemin complet.
#[tauri::command]
pub fn attach_allow(app: tauri::AppHandle, root: String, path: String) -> Result<String, String> {
    let p = plain(&existing(&root, &path)?);
    app.asset_protocol_scope().allow_file(&p).map_err(|e| e.to_string())?;
    Ok(p.display().to_string())
}

/// Ouvre le fichier avec l'application par défaut du système, pour les types connus seulement.
#[tauri::command]
pub fn attach_open(root: String, path: String) -> Result<(), String> {
    let p = plain(&existing(&root, &path)?);
    let e = ext_of(&path);
    if !OPENABLE.contains(&e.as_str()) {
        return Err(format!("« .{e} » ne s'ouvre pas depuis Vaultimate"));
    }
    #[cfg(target_os = "windows")]
    let mut cmd = std::process::Command::new("explorer");
    #[cfg(target_os = "macos")]
    let mut cmd = std::process::Command::new("open");
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    let mut cmd = std::process::Command::new("xdg-open");
    cmd.arg(&p).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Copie une vidéo, une image ou un son du vault dans les rushes du Studio, sans rien écraser.
#[tauri::command(async)]
pub fn attach_to_studio(app: tauri::AppHandle, root: String, path: String) -> Result<String, String> {
    let p = plain(&existing(&root, &path)?);
    let dir = crate::studiofs::studio_dir_get(app)?.dir;
    crate::studiofs::import_one(&dir, &p)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("vh-attach-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn refuse_les_chemins_dangereux() {
        for bad in ["", "/a.png", "a\\b.png", "../a.png", "a/../b.png", ".vaultimate/x.png", "a/.git/x.png", "a.exe", "a.HTML", "note.md", "x/y:z.png", "CON.png", "a//b.png", ".hidden.png"] {
            assert!(clean_rel(bad).is_err(), "{bad} aurait dû être refusé");
        }
        assert_eq!(clean_rel("attachments/Photo 1.png").unwrap(), vec!["attachments", "Photo 1.png"]);
    }

    #[test]
    fn decode_les_en_tetes() {
        assert_eq!(pct_decode("attachments%2FPhoto%20%C3%A9t%C3%A9.png").unwrap(), "attachments/Photo été.png");
        assert!(pct_decode("%zz").is_err());
        assert!(pct_decode("%4").is_err());
    }

    #[test]
    fn enregistre_cree_le_dossier_et_n_ecrase_jamais() {
        let d = tmp("save");
        let root = d.to_string_lossy().to_string();
        assert_eq!(save_bytes(&root, "attachments/a.png", b"abc").unwrap(), "attachments/a.png");
        assert_eq!(fs::read(d.join("attachments/a.png")).unwrap(), b"abc");
        let again = save_bytes(&root, "attachments/a.png", b"autre");
        assert!(again.is_err());
        assert_eq!(fs::read(d.join("attachments/a.png")).unwrap(), b"abc");
        assert!(save_bytes(&root, "attachments/vide.png", b"").is_err());
        assert!(save_bytes(&root, "../dehors.png", b"x").is_err());
        assert!(!d.parent().unwrap().join("dehors.png").exists());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn la_liste_ignore_notes_caches_et_fichiers_dangereux() {
        let d = tmp("list");
        fs::create_dir_all(d.join("a/.git")).unwrap();
        fs::create_dir_all(d.join(".vaultimate")).unwrap();
        for f in ["n.md", "a/photo.PNG", "a/doc.pdf", "a/run.exe", "a/.git/x.png", ".vaultimate/t.png", "sans-extension"] {
            fs::write(d.join(f), "x").unwrap();
        }
        let l = attach_list(d.to_string_lossy().to_string()).unwrap();
        let names: Vec<&str> = l.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(names, vec!["a/doc.pdf", "a/photo.PNG"]);
        let _ = fs::remove_dir_all(&d);
    }
}
