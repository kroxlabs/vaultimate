//! Couvertures (miniatures) : une image d'un film ou d'une photo du Studio, extraite ici ; le titre est dessiné par l'interface, puis le PNG fini est rangé dans `exports/couvertures/`.
use crate::studio::{cmd, safe_join};
use crate::studiofs::{free, init};
use std::path::Path;

const FRAMES: &str = "rendus/couvertures";
const OUT: &str = "exports/couvertures";

/// Une image à l'instant `at` (secondes) du fichier, en JPEG de haute qualité dans `rendus/couvertures/`. Une photo donne la photo.
#[tauri::command(async)]
pub fn studio_cover_frame(root: String, rel: String, at: Option<f64>) -> Result<String, String> {
    let source = safe_join(&root, &rel)?;
    let folder = Path::new(&root).join(FRAMES);
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let at = at.filter(|t| t.is_finite() && *t >= 0.0).unwrap_or(0.0);
    let target_rel = format!("{FRAMES}/{}-{}.jpg", rel.replace('/', "-"), (at * 1000.0) as u64);
    let target = Path::new(&root).join(&target_rel);
    let done = cmd("ffmpeg").args(["-hide_banner", "-loglevel", "error", "-y", "-ss", &format!("{at:.3}"), "-i"]).arg(&source).args(["-frames:v", "1", "-q:v", "2"]).arg(&target).output()
        .map_err(|_| "ffmpeg est introuvable.".to_string())?;
    if !done.status.success() || !target.is_file() {
        return Err(format!("Aucune image à {at:.1} s : {}", String::from_utf8_lossy(&done.stderr).lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("l'instant est peut-être après la fin")));
    }
    Ok(target_rel)
}

/// Range le PNG fini (corps de la requête, nom dans l'en-tête `x-name`) dans `exports/couvertures/`, sans rien écraser. Rend le chemin.
#[tauri::command(async)]
pub fn studio_cover_put(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let head = |k: &str| -> Result<String, String> { request.headers().get(k).and_then(|v| v.to_str().ok()).map(crate::studio::percent_decode).ok_or_else(|| format!("en-tête {k} manquant")) };
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("image attendue".into()) };
    save_cover(&head("x-root")?, &head("x-name")?, bytes)
}

pub fn save_cover(root: &str, name: &str, png: &[u8]) -> Result<String, String> {
    if !png.starts_with(&[0x89, b'P', b'N', b'G']) { return Err("Ce n'est pas une image PNG.".into()); }
    init(root)?;
    let stem: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(40).collect();
    let folder = Path::new(root).join(OUT);
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let target = free(&folder, &format!("{}.png", if stem.is_empty() { "couverture" } else { &stem }));
    std::fs::write(&target, png).map_err(|e| format!("Écriture impossible : {e}"))?;
    Ok(format!("{OUT}/{}", target.file_name().and_then(|n| n.to_str()).unwrap_or("couverture.png")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("vh-cover-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn range_un_png_sans_ecraser_et_refuse_le_reste() {
        let d = temp("put").to_string_lossy().to_string();
        let png = [0x89, b'P', b'N', b'G', 1, 2, 3];
        assert_eq!(save_cover(&d, "Ma couverture!", &png).unwrap(), "exports/couvertures/Macouverture.png");
        assert_eq!(save_cover(&d, "Ma couverture!", &png).unwrap(), "exports/couvertures/Macouverture-2.png");
        assert!(save_cover(&d, "x", b"GIF89a").unwrap_err().contains("PNG"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn extrait_une_image_d_une_video() {
        let d = temp("frame");
        let clip = d.join("rush");
        std::fs::create_dir_all(&clip).unwrap();
        let made = cmd("ffmpeg").args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25:duration=2", "-c:v", "mpeg4"]).arg(clip.join("a.mp4")).output().unwrap();
        assert!(made.status.success());
        let rel = studio_cover_frame(d.to_string_lossy().to_string(), "rush/a.mp4".into(), Some(1.0)).unwrap();
        assert!(d.join(&rel).metadata().unwrap().len() > 500);
        assert!(studio_cover_frame(d.to_string_lossy().to_string(), "rush/a.mp4".into(), Some(50.0)).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }
}
