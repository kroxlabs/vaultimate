//! Export des affiches dans `projets/<projet>/` : `projet.json` à la racine (réécrit), PNG et PDF dans `exports/` (jamais écrasés).

use std::fs;
use std::path::{Path, PathBuf};

fn safe_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 60 && !s.starts_with('.') && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
}

fn decode(s: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0);
    for c in s.bytes() {
        let v = match c { b'A'..=b'Z' => c - b'A', b'a'..=b'z' => c - b'a' + 26, b'0'..=b'9' => c - b'0' + 52, b'+' => 62, b'/' => 63, b'=' => continue, _ => return Err("données invalides".into()) };
        acc = (acc << 6) | v as u32;
        bits += 6;
        if bits >= 8 { bits -= 8; out.push((acc >> bits) as u8); acc &= (1 << bits) - 1; }
    }
    Ok(out)
}

/// Nom libre : `affiche.png`, puis `affiche-2.png`, `affiche-3.png`…
fn free(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let mut p = dir.join(format!("{stem}.{ext}"));
    let mut n = 2;
    while p.exists() { p = dir.join(format!("{stem}-{n}.{ext}")); n += 1; }
    p
}

pub fn write(root: &str, project: &str, file: &str, bytes: &[u8]) -> Result<String, String> {
    if !safe_name(project) || !safe_name(file) || project.contains('.') { return Err("nom refusé".into()); }
    let (stem, ext) = file.rsplit_once('.').ok_or("nom refusé")?;
    if !matches!(ext, "png" | "pdf" | "json") || (ext == "json" && file != "projet.json") { return Err("type de fichier refusé".into()); }
    let base = Path::new(root).canonicalize().map_err(|e| e.to_string())?;
    let mut dir = base.join("affiches").join(project);
    if ext != "json" { dir = dir.join("exports"); }
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Un lien symbolique ne doit pas faire écrire hors de l'espace.
    if !dir.canonicalize().map_err(|e| e.to_string())?.starts_with(&base) { return Err("dossier refusé".into()); }
    let target = if ext == "json" { dir.join(file) } else { free(&dir, stem, ext) };
    if target.is_symlink() { return Err("fichier refusé".into()); }
    fs::write(&target, bytes).map_err(|e| e.to_string())?;
    Ok(target.strip_prefix(&base).unwrap_or(&target).to_string_lossy().replace('\\', "/"))
}

/// Vue de l'IA (`poster_view`) : PNG rangé dans `rendus/`, jamais écrasé. Renvoie le chemin relatif.
pub fn write_render(root: &str, file: &str, bytes: &[u8]) -> Result<String, String> {
    if !safe_name(file) { return Err("nom refusé".into()); }
    let (stem, ext) = file.rsplit_once('.').ok_or("nom refusé")?;
    if ext != "png" { return Err("type de fichier refusé".into()); }
    let base = Path::new(root).canonicalize().map_err(|e| e.to_string())?;
    let dir = base.join("rendus");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if !dir.canonicalize().map_err(|e| e.to_string())?.starts_with(&base) { return Err("dossier refusé".into()); }
    let target = free(&dir, stem, ext);
    if target.is_symlink() { return Err("fichier refusé".into()); }
    fs::write(&target, bytes).map_err(|e| e.to_string())?;
    Ok(target.strip_prefix(&base).unwrap_or(&target).to_string_lossy().replace('\\', "/"))
}

/// Exports d'un diagramme dans `Diagrammes/`, sans jamais écraser.
pub fn write_diagram(root: &str, file: &str, bytes: &[u8]) -> Result<String, String> {
    if !safe_name(file) { return Err("nom refusé".into()); }
    let (stem, ext) = file.rsplit_once('.').ok_or("nom refusé")?;
    if !matches!(ext, "png" | "pdf" | "sql" | "mmd" | "puml") { return Err("type de fichier refusé".into()); }
    let base = Path::new(root).canonicalize().map_err(|e| e.to_string())?;
    let dir = base.join("Diagrammes");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if !dir.canonicalize().map_err(|e| e.to_string())?.starts_with(&base) { return Err("dossier refusé".into()); }
    let target = free(&dir, stem, ext);
    fs::write(&target, bytes).map_err(|e| e.to_string())?;
    Ok(target.strip_prefix(&base).unwrap_or(&target).to_string_lossy().replace('\\', "/"))
}

#[tauri::command(async)]
pub fn diagram_export(root: String, file: String, data: String) -> Result<String, String> {
    if data.len() > 80_000_000 { return Err("fichier trop gros".into()); }
    write_diagram(&root, &file, &decode(&data)?)
}

#[tauri::command(async)]
pub fn poster_export(root: String, project: String, file: String, data: String) -> Result<String, String> {
    if data.len() > 80_000_000 { return Err("fichier trop gros".into()); }
    write(&root, &project, &file, &decode(&data)?)
}

#[tauri::command(async)]
pub fn poster_render(root: String, file: String, data: String) -> Result<String, String> {
    if data.len() > 12_000_000 { return Err("image trop grosse".into()); }
    write_render(&root, &file, &decode(&data)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn range_les_vues_de_l_ia_sans_ecraser() {
        let d = std::env::temp_dir().join(format!("vh-render-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        let root = d.to_string_lossy().to_string();
        assert_eq!(write_render(&root, "vue-a.png", b"a").unwrap(), "rendus/vue-a.png");
        assert_eq!(write_render(&root, "vue-a.png", b"b").unwrap(), "rendus/vue-a-2.png");
        assert!(write_render(&root, "../a.png", b"a").is_err());
        assert!(write_render(&root, "a.pdf", b"a").is_err());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn range_les_exports_sans_ecraser() {
        let d = std::env::temp_dir().join(format!("vh-poster-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        let root = d.to_string_lossy().to_string();
        assert_eq!(write(&root, "promo", "promo.png", b"a").unwrap(), "affiches/promo/exports/promo.png");
        assert_eq!(write(&root, "promo", "promo.png", b"b").unwrap(), "affiches/promo/exports/promo-2.png");
        assert_eq!(write(&root, "promo", "projet.json", b"{}").unwrap(), "affiches/promo/projet.json");
        assert!(write(&root, "..", "a.png", b"a").is_err());
        assert!(write(&root, "promo", "../a.png", b"a").is_err());
        assert!(write(&root, "promo", "a.exe", b"a").is_err());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn exporte_les_diagrammes() {
        let d = std::env::temp_dir().join(format!("vh-diagram-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        let root = d.to_string_lossy().to_string();
        assert_eq!(write_diagram(&root, "base.sql", b"a").unwrap(), "Diagrammes/base.sql");
        assert_eq!(write_diagram(&root, "base.sql", b"b").unwrap(), "Diagrammes/base-2.sql");
        assert!(write_diagram(&root, "base.exe", b"a").is_err());
        assert!(write_diagram(&root, "../base.sql", b"a").is_err());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn decode_le_base64() {
        assert_eq!(decode("Ym9uam91cg==").unwrap(), b"bonjour");
        assert!(decode("***").is_err());
    }
}
