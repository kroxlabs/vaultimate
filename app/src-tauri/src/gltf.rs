//! Un .gltf renvoie à d'autres fichiers (.bin, textures) : ici ils sont lus dans le dossier du Studio et glissés dans le JSON en data-URI,
//! pour que l'interface reçoive un seul document complet. Rien ne sort du dossier du Studio ; le total ne dépasse pas 60 Mo.
use std::path::Path;

const LIMIT: u64 = 60_000_000;

pub fn encode_b64(b: &[u8]) -> String {
    const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut o = String::with_capacity(b.len() * 4 / 3 + 4);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 { if i <= c.len() { o.push(T[((n >> (18 - 6 * i)) & 63) as usize] as char); } else { o.push('='); } }
    }
    o
}
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes(); let mut out: Vec<u8> = vec![]; let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() { if let Some(v) = s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()) { out.push(v); i += 3; continue; } }
        out.push(b[i]); i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}
/// `dir` + `name` en résolvant les `..` à la main : sous Windows, un chemin canonique (préfixe \\?\\) ne les comprend pas.
fn lexical_join(dir: &Path, name: &str) -> std::path::PathBuf {
    let mut p = dir.to_path_buf();
    for part in name.split('/') { match part { "" | "." => {}, ".." => { p.pop(); }, x => p.push(x) } }
    p
}
fn mime_of(name: &str) -> Option<&'static str> {
    match name.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "bin" => Some("application/octet-stream"), "png" => Some("image/png"), "jpg" | "jpeg" => Some("image/jpeg"), "webp" => Some("image/webp"), _ => None,
    }
}
/// `json` : le contenu du .gltf ; `dir` : son dossier ; `base` : la racine du Studio (déjà canonique).
pub fn inline(json: &[u8], dir: &Path, base: &Path) -> Result<Vec<u8>, String> {
    let mut doc: serde_json::Value = serde_json::from_slice(json).map_err(|e| format!("gltf illisible : {e}"))?;
    let mut total = json.len() as u64;
    for key in ["buffers", "images"] {
        let Some(list) = doc.get_mut(key).and_then(|v| v.as_array_mut()) else { continue };
        for item in list.iter_mut() {
            let Some(uri) = item.get("uri").and_then(|u| u.as_str()).map(|s| s.to_string()) else { continue };
            if uri.starts_with("data:") { continue; }
            if uri.contains("://") || uri.starts_with('/') || uri.contains(':') || uri.contains('\\') { return Err(format!("gltf : fichier lié refusé ({uri}) : seuls les fichiers du dossier du Studio sont lus")); }
            let name = percent_decode(&uri);
            let mime = mime_of(&name).ok_or_else(|| format!("gltf : type de fichier lié non pris en charge ({uri}) : .bin, .png, .jpg ou .webp"))?;
            let real = lexical_join(dir, &name).canonicalize().map_err(|_| format!("gltf : fichier lié introuvable ({uri})"))?;
            if !real.starts_with(base) || !real.is_file() { return Err(format!("gltf : fichier lié hors du dossier du Studio ({uri})")); }
            if real.strip_prefix(base).map(|r| r.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.'))).unwrap_or(true) { return Err(format!("gltf : fichier lié dans un dossier caché ({uri})")); }
            total += real.metadata().map(|m| m.len()).unwrap_or(0);
            if total > LIMIT { return Err("gltf : modèle et fichiers liés trop lourds (60 Mo au plus en tout).".into()); }
            let bytes = std::fs::read(&real).map_err(|e| e.to_string())?;
            item["uri"] = serde_json::Value::String(format!("data:{mime};base64,{}", encode_b64(&bytes)));
        }
    }
    serde_json::to_vec(&doc).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn un_nom_mal_code_ne_fait_pas_planter() { assert_eq!(percent_decode("a%éb.bin"), "a%éb.bin"); assert_eq!(percent_decode("a%20b"), "a b"); }
    #[test]
    fn encode_b64_connu() { assert_eq!(encode_b64(b"Man"), "TWFu"); assert_eq!(encode_b64(b"Ma"), "TWE="); assert_eq!(encode_b64(b"M"), "TQ=="); }
    #[test]
    fn les_fichiers_lies_sont_glisses_dans_le_json_et_rien_ne_sort_du_dossier() {
        let dir = std::env::temp_dir().join(format!("gltf{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("m/tex")).unwrap(); std::fs::write(dir.join("secret.png"), b"x").unwrap();
        std::fs::write(dir.join("m/a.bin"), [1u8, 2, 3, 4]).unwrap(); std::fs::write(dir.join("m/tex/une couleur.png"), b"PNGDATA").unwrap();
        let base = dir.canonicalize().unwrap(); let d = base.join("m");
        let ok = br#"{"buffers":[{"uri":"a.bin","byteLength":4}],"images":[{"uri":"tex/une%20couleur.png"},{"uri":"data:image/png;base64,AAAA"}]}"#;
        let out: serde_json::Value = serde_json::from_slice(&inline(ok, &d, &base).unwrap()).unwrap();
        assert_eq!(out["buffers"][0]["uri"], "data:application/octet-stream;base64,AQIDBA==");
        assert_eq!(out["images"][0]["uri"], format!("data:image/png;base64,{}", encode_b64(b"PNGDATA")));
        assert_eq!(out["images"][1]["uri"], "data:image/png;base64,AAAA");
        // ../ qui reste dans le Studio : permis ; qui en sort : refusé
        std::fs::write(dir.join("ok.png"), b"o").unwrap();
        assert!(inline(br#"{"images":[{"uri":"../ok.png"}]}"#, &d, &base).is_ok());
        let sub = d.clone(); let inner_base = base.join("m");
        assert!(inline(br#"{"images":[{"uri":"../secret.png"}]}"#, &sub, &inner_base).is_err(), "sort du dossier");
        for bad in ["http://x/a.png", "C:/a.png", "/etc/a.png", "a.exe", "absent.png"] {
            assert!(inline(format!(r#"{{"images":[{{"uri":"{bad}"}}]}}"#).as_bytes(), &d, &base).is_err(), "{bad}");
        }
        // un dossier caché (.obsidian, .git…) n'est jamais lu
        std::fs::create_dir_all(base.join(".cache")).unwrap(); std::fs::write(base.join(".cache/t.png"), b"x").unwrap();
        assert!(inline(br#"{"images":[{"uri":"../.cache/t.png"}]}"#, &d, &base).is_err(), "dossier caché");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
