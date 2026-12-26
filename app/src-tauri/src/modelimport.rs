//! Un modèle 3D venu de l'extérieur (une IA génératrice, un site, un autre logiciel) entre dans le dossier du Studio.
//! Le fichier est contrôlé sur son contenu (pas seulement son extension), copié dans `modeles/<nom>/` avec les fichiers qu'il cite
//! (`.mtl`, `.bin`, textures), sans jamais écraser un modèle déjà là. Rien n'est téléchargé : la source est un fichier de cet ordinateur.
use serde::Serialize;
use std::path::Path;

const MODELS_DIR: &str = "modeles";
const MAX_MODEL: u64 = 60_000_000;
const MAX_TOTAL: u64 = 120_000_000;
const MAX_SIDE_FILES: usize = 24;
const MODEL_EXT: [&str; 5] = ["glb", "gltf", "obj", "stl", "fbx"];
const SIDE_EXT: [&str; 6] = ["mtl", "bin", "png", "jpg", "jpeg", "webp"];

#[derive(Serialize, Debug, PartialEq)]
pub struct Imported {
    /// Chemin du modèle dans le dossier du Studio.
    pub rel: String,
    /// Les fichiers d'accompagnement copiés avec lui.
    pub files: Vec<String>,
    /// Fichiers cités par le modèle mais absents ou refusés : le modèle s'affichera sans eux.
    pub missing: Vec<String>,
    pub bytes: u64,
    /// Le fichier était déjà dans le dossier du Studio : rien n'a été copié.
    pub reused: bool,
}

/// Le contenu est bien celui d'un modèle de ce type (une photo ou un texte renommés en `.glb` sont refusés).
pub fn looks_like(ext: &str, bytes: &[u8]) -> bool {
    let head = &bytes[..bytes.len().min(65_536)];
    let text = || String::from_utf8_lossy(head).into_owned();
    match ext {
        "glb" => bytes.starts_with(b"glTF"),
        "gltf" => serde_json::from_slice::<serde_json::Value>(bytes).map(|v| v.get("asset").is_some_and(|a| a.is_object())).unwrap_or(false),
        "fbx" => bytes.starts_with(b"Kaydara FBX Binary") || text().trim_start().starts_with("; FBX"),
        "obj" => !head.iter().take(4096).any(|&b| b == 0) && { let t = text(); t.lines().any(|l| l.starts_with("v ")) && t.lines().any(|l| l.starts_with("f ") || l.starts_with("l ") || l.starts_with("p ")) },
        "stl" => {
            let ascii = bytes.starts_with(b"solid") && String::from_utf8_lossy(&bytes[..bytes.len().min(2048)]).contains("facet");
            let binary = bytes.len() >= 84 && { let n = u32::from_le_bytes([bytes[80], bytes[81], bytes[82], bytes[83]]) as u64; n > 0 && bytes.len() as u64 == 84 + 50 * n };
            ascii || binary
        }
        _ => false,
    }
}
/// Un nom de fichier sûr : jamais de chemin, jamais de caractère interdit sous Windows.
fn plain_name(n: &str) -> Option<String> {
    let n = n.trim();
    (!n.is_empty() && n.len() < 120 && !n.starts_with('.') && !n.chars().any(|c| c.is_control() || "/\\:*?\"<>|".contains(c)) && n != "..").then(|| n.to_string())
}
fn extension(n: &str) -> String { n.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default() }
/// Le nom du dossier du modèle : lettres, chiffres, tiret et soulignement, 60 signes au plus.
fn stem_of(raw: &str) -> String {
    let s: String = raw.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '-' }).collect();
    let s = s.trim_matches('-').chars().take(60).collect::<String>();
    if s.is_empty() { "modele".into() } else { s }
}
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes(); let mut out = vec![]; let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() { if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) { out.push(v); i += 3; continue; } }
        out.push(b[i]); i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}
/// Les fichiers que le modèle cite : `uri` d'un .gltf, `mtllib` d'un .obj, puis les textures de chaque .mtl.
fn referenced(ext: &str, bytes: &[u8], dir: &Path) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    fn add(out: &mut Vec<String>, n: String) { if !out.contains(&n) { out.push(n); } }
    match ext {
        "gltf" => if let Ok(v) = serde_json::from_slice::<serde_json::Value>(bytes) {
            for key in ["buffers", "images"] { for item in v.get(key).and_then(|x| x.as_array()).into_iter().flatten() { if let Some(u) = item.get("uri").and_then(|u| u.as_str()) { if !u.starts_with("data:") { add(&mut out, percent_decode(u)); } } } }
        },
        "obj" => {
            let text = String::from_utf8_lossy(bytes);
            for l in text.lines() { if let Some(rest) = l.trim().strip_prefix("mtllib ") { for n in rest.split_whitespace() { add(&mut out, n.to_string()); } } }
            for m in out.clone().into_iter().filter(|n| extension(n) == "mtl") {
                let Some(name) = plain_name(&m) else { continue };
                let Ok(mtl) = std::fs::read_to_string(dir.join(&name)) else { continue };
                for l in mtl.lines() {
                    let l = l.trim();
                    let is_map = l.split_whitespace().next().is_some_and(|k| k.starts_with("map_") || k == "bump" || k == "norm" || k == "disp" || k == "decal");
                    if is_map { if let Some(t) = l.split_whitespace().last() { add(&mut out, t.to_string()); } }
                }
            }
        }
        _ => {}
    }
    out
}
/// Copie `from` (un fichier de cet ordinateur, chemin absolu) dans `modeles/<nom>/` du dossier du Studio.
pub fn import(root: &str, from: &str, name: Option<&str>) -> Result<Imported, String> {
    let src = Path::new(from);
    if !src.is_absolute() { return Err("`from` doit être le chemin complet du fichier sur cet ordinateur".into()); }
    let meta = std::fs::symlink_metadata(src).map_err(|_| format!("Fichier introuvable : {from}"))?;
    if meta.file_type().is_symlink() || !meta.is_file() { return Err(format!("Ce n'est pas un fichier ordinaire : {from}")); }
    let file_name = src.file_name().and_then(|n| n.to_str()).ok_or("Nom de fichier illisible")?;
    let ext = extension(file_name);
    if !MODEL_EXT.contains(&ext.as_str()) { return Err(format!("Modèle refusé (glb, gltf, obj, stl ou fbx attendu) : {file_name}")); }
    if meta.len() > MAX_MODEL { return Err("Modèle trop lourd (60 Mo au plus).".into()); }
    let bytes = std::fs::read(src).map_err(|e| e.to_string())?;
    if !looks_like(&ext, &bytes) { return Err(format!("{file_name} n'a pas le contenu d'un modèle .{ext} : fichier refusé")); }
    let base = Path::new(root).canonicalize().map_err(|e| e.to_string())?;
    let real = src.canonicalize().map_err(|e| e.to_string())?;
    if let Ok(inside) = real.strip_prefix(&base) {
        let rel = inside.to_string_lossy().replace('\\', "/");
        return Ok(Imported { rel, files: vec![], missing: vec![], bytes: bytes.len() as u64, reused: true });
    }
    let stem = stem_of(name.filter(|n| !n.trim().is_empty()).unwrap_or_else(|| file_name.rsplit_once('.').map_or(file_name, |(s, _)| s)));
    let models = base.join(MODELS_DIR);
    let (mut folder, mut n) = (stem.clone(), 2);
    while models.join(&folder).exists() { folder = format!("{stem}-{n}"); n += 1; }
    let dir = models.join(&folder);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if !dir.canonicalize().map_err(|e| e.to_string())?.starts_with(&base) { let _ = std::fs::remove_dir_all(&dir); return Err("dossier refusé".into()); }
    let main = format!("{folder}.{ext}");
    let (mut total, mut files, mut missing) = (bytes.len() as u64, vec![], vec![]);
    let from_dir = src.parent().unwrap_or(Path::new("."));
    let mut run = || -> Result<(), String> {
        std::fs::write(dir.join(&main), &bytes).map_err(|e| e.to_string())?;
        for r in referenced(&ext, &bytes, from_dir) {
            let ok = plain_name(&r).filter(|n| SIDE_EXT.contains(&extension(n).as_str()));
            let Some(side) = ok else { missing.push(r); continue };
            let path = from_dir.join(&side);
            let Ok(m) = std::fs::symlink_metadata(&path) else { missing.push(side); continue };
            if m.file_type().is_symlink() || !m.is_file() || files.len() >= MAX_SIDE_FILES || total + m.len() > MAX_TOTAL { missing.push(side); continue; }
            std::fs::copy(&path, dir.join(&side)).map_err(|e| e.to_string())?;
            total += m.len(); files.push(side);
        }
        Ok(())
    };
    if let Err(e) = run() { let _ = std::fs::remove_dir_all(&dir); return Err(e); }
    Ok(Imported { rel: format!("{MODELS_DIR}/{folder}/{main}"), files, missing, bytes: total, reused: false })
}
#[tauri::command(async)]
pub fn studio_model_import(root: String, from: String, name: Option<String>) -> Result<Imported, String> { import(&root, &from, name.as_deref()) }

#[cfg(test)]
mod tests {
    use super::*;
    fn tmp(tag: &str) -> std::path::PathBuf { let d = std::env::temp_dir().join(format!("mimp-{tag}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }
    fn glb() -> Vec<u8> { let mut b = b"glTF".to_vec(); b.extend([2, 0, 0, 0, 12, 0, 0, 0]); b }
    const OBJ: &str = "mtllib m.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n";

    #[test]
    fn a_glb_is_copied_into_its_own_folder_and_never_overwrites() {
        let (studio, out) = (tmp("a-studio"), tmp("a-out"));
        std::fs::write(out.join("Robot v2.glb"), glb()).unwrap();
        let from = out.join("Robot v2.glb").to_string_lossy().to_string();
        let root = studio.to_string_lossy().to_string();
        let a = import(&root, &from, None).unwrap();
        assert_eq!(a.rel, "modeles/Robot-v2/Robot-v2.glb"); assert!(!a.reused && a.files.is_empty());
        assert!(studio.join("modeles/Robot-v2/Robot-v2.glb").is_file());
        let b = import(&root, &from, None).unwrap(); assert_eq!(b.rel, "modeles/Robot-v2-2/Robot-v2-2.glb");
        let c = import(&root, &from, Some("../évil/..")).unwrap(); assert_eq!(c.rel, "modeles/vil/vil.glb", "le nom demandé ne sort jamais du dossier");
        let _ = std::fs::remove_dir_all(&studio); let _ = std::fs::remove_dir_all(&out);
    }
    #[test]
    fn an_obj_brings_its_mtl_and_textures_and_reports_what_is_missing() {
        let (studio, out) = (tmp("b-studio"), tmp("b-out"));
        std::fs::write(out.join("pot.obj"), OBJ).unwrap();
        std::fs::write(out.join("m.mtl"), "newmtl a\nmap_Kd peau.png\nmap_Bump -bm 1 bosse.png\nmap_Ks ../secret.png\n").unwrap();
        std::fs::write(out.join("peau.png"), b"png").unwrap();
        let r = import(&studio.to_string_lossy(), &out.join("pot.obj").to_string_lossy(), None).unwrap();
        assert_eq!(r.files, vec!["m.mtl".to_string(), "peau.png".to_string()]);
        assert_eq!(r.missing, vec!["bosse.png".to_string(), "../secret.png".to_string()], "absent ou refusé : signalé, jamais copié");
        assert!(studio.join("modeles/pot/m.mtl").is_file() && !studio.join("modeles/secret.png").exists());
        let _ = std::fs::remove_dir_all(&studio); let _ = std::fs::remove_dir_all(&out);
    }
    #[test]
    fn a_gltf_brings_its_bin_and_images_but_not_embedded_data() {
        let (studio, out) = (tmp("c-studio"), tmp("c-out"));
        let json = r#"{"asset":{"version":"2.0"},"buffers":[{"uri":"scene.bin","byteLength":4},{"uri":"data:application/octet-stream;base64,AAAA","byteLength":3}],"images":[{"uri":"tex%20un.png"}]}"#;
        std::fs::write(out.join("scene.gltf"), json).unwrap(); std::fs::write(out.join("scene.bin"), [0u8; 4]).unwrap(); std::fs::write(out.join("tex un.png"), b"p").unwrap();
        let r = import(&studio.to_string_lossy(), &out.join("scene.gltf").to_string_lossy(), Some("ma scène")).unwrap();
        assert_eq!(r.rel, "modeles/ma-sc-ne/ma-sc-ne.gltf"); assert_eq!(r.files, vec!["scene.bin".to_string(), "tex un.png".to_string()]); assert!(r.missing.is_empty());
        let _ = std::fs::remove_dir_all(&studio); let _ = std::fs::remove_dir_all(&out);
    }
    #[test]
    fn content_is_checked_not_just_the_extension() {
        assert!(looks_like("glb", &glb()) && !looks_like("glb", b"not a model"));
        assert!(looks_like("obj", OBJ.as_bytes()) && !looks_like("obj", b"hello\nworld\n") && !looks_like("obj", &[0u8; 100]));
        assert!(looks_like("stl", b"solid x\n facet normal 0 0 1\n") && !looks_like("stl", b"solid but nothing else"));
        let mut bin = vec![0u8; 84 + 50]; bin[80] = 1; assert!(looks_like("stl", &bin)); bin.push(0); assert!(!looks_like("stl", &bin));
        assert!(looks_like("fbx", b"Kaydara FBX Binary  \0") && looks_like("fbx", b"; FBX 7.4.0 project file") && !looks_like("fbx", b"x"));
        assert!(looks_like("gltf", br#"{"asset":{"version":"2.0"}}"#) && !looks_like("gltf", br#"{"a":1}"#) && !looks_like("gltf", b"nope"));
        assert!(!looks_like("png", b"x"));
    }
    #[test]
    fn refusals_leave_nothing_behind() {
        let (studio, out) = (tmp("d-studio"), tmp("d-out")); let root = studio.to_string_lossy().to_string();
        std::fs::write(out.join("faux.glb"), b"ce n'est pas un modele").unwrap(); std::fs::write(out.join("a.txt"), b"x").unwrap();
        assert!(import(&root, &out.join("faux.glb").to_string_lossy(), None).is_err());
        assert!(import(&root, &out.join("a.txt").to_string_lossy(), None).is_err());
        assert!(import(&root, "relatif/x.glb", None).is_err());
        assert!(import(&root, &out.join("absent.glb").to_string_lossy(), None).is_err());
        assert!(import(&root, &out.to_string_lossy(), None).is_err(), "un dossier n'est pas un modèle");
        assert!(!studio.join("modeles").exists() || std::fs::read_dir(studio.join("modeles")).unwrap().next().is_none());
        let _ = std::fs::remove_dir_all(&studio); let _ = std::fs::remove_dir_all(&out);
    }
    #[test]
    fn a_model_already_in_the_studio_is_not_copied() {
        let studio = tmp("e-studio"); std::fs::create_dir_all(studio.join("medias")).unwrap(); std::fs::write(studio.join("medias/x.glb"), glb()).unwrap();
        let r = import(&studio.to_string_lossy(), &studio.join("medias/x.glb").to_string_lossy(), None).unwrap();
        assert!(r.reused); assert_eq!(r.rel, "medias/x.glb"); assert!(!studio.join("modeles").exists());
        let _ = std::fs::remove_dir_all(&studio);
    }
}
