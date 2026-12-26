//! Texte à l'écran d'une référence : quelques images de la vidéo passées à Tesseract, un programme libre (Apache-2.0) que l'utilisateur installe lui-même.
//! Rien n'est envoyé nulle part : tout se passe sur sa machine. Sans Tesseract, la réponse l'explique au lieu d'échouer.
use serde::Serialize;
use crate::studio::{cmd, safe_join, studio_probe};

#[derive(Serialize, Debug, PartialEq)]
pub struct Seen { pub t: f64, pub text: String }
#[derive(Serialize, Debug)]
pub struct Read { pub available: bool, pub items: Vec<Seen> }

/// Tesseract livré avec l'app : dossier `tesseract/` à côté de l'exécutable (Windows) ou dans `Resources/` (macOS), avec son `tessdata/`.
fn shipped(dirs: &[Option<std::path::PathBuf>]) -> Vec<String> {
    let name = if cfg!(windows) { "tesseract.exe" } else { "tesseract" };
    dirs.iter().flatten().map(|d| d.join("tesseract").join(name)).filter(|p| p.is_file()).map(|p| p.to_string_lossy().to_string()).collect()
}
/// Programmes essayés dans l'ordre : celui livré avec l'app, le PATH, puis les emplacements d'installation usuels.
pub(crate) fn candidates() -> Vec<String> {
    let exe = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.to_path_buf()));
    let mut v = shipped(&[std::env::var_os("VAULTIMATE_BIN_DIR").map(std::path::PathBuf::from), exe.clone(), exe.and_then(|d| d.parent().map(|p| p.join("Resources")))]);
    v.push("tesseract".to_string());
    v.extend(["C:\\Program Files\\Tesseract-OCR\\tesseract.exe", "/opt/homebrew/bin/tesseract", "/usr/local/bin/tesseract"].iter().map(|s| s.to_string()));
    v
}
fn lang_ok(l: &str) -> bool { (2..=24).contains(&l.len()) && l.chars().all(|c| c.is_ascii_lowercase() || c == '+' || c == '_') }
/// On ne garde que des lignes qui ressemblent à du texte lu (au moins 3 lettres ou chiffres), espaces resserrés.
pub fn clean(raw: &str) -> String {
    raw.lines().map(|l| l.split_whitespace().collect::<Vec<_>>().join(" ")).filter(|l| l.chars().filter(|c| c.is_alphanumeric()).count() >= 3).collect::<Vec<_>>().join("\n")
}

pub fn read_with(bins: &[String], root: &str, rel: &str, times: &[f64], lang: Option<&str>) -> Result<Read, String> {
    let probe = studio_probe(root.to_string(), rel.to_string())?;
    if !probe.video { return Err("Ce fichier n'a pas d'image.".into()); }
    let f = safe_join(root, rel)?;
    let lang = lang.filter(|l| lang_ok(l)).unwrap_or("eng");
    let mut ts: Vec<f64> = times.iter().copied().filter(|t| t.is_finite() && *t >= 0.0 && *t <= probe.duration).take(12).collect();
    if ts.is_empty() { let n = 8; ts = (0..n).map(|i| ((i as f64 + 0.5) * probe.duration / n as f64 * 100.0).round() / 100.0).collect(); }
    let dir = std::env::temp_dir().join(format!("vh-ocr-{}-{}", std::process::id(), ts.len())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut bin: Option<&String> = None; let mut items = Vec::new();
    for (i, t) in ts.iter().enumerate() {
        let img = dir.join(format!("f{i}.png"));
        let ok = cmd("ffmpeg").args(["-v", "error", "-y", "-ss", &t.to_string(), "-i"]).arg(&f).args(["-frames:v", "1", "-vf", "scale='min(1280,iw)':-2,format=gray"]).arg(&img).status().map(|s| s.success()).unwrap_or(false);
        if !ok || !img.exists() { continue; }
        let mut out = None;
        for b in bin.map(|b| vec![b]).unwrap_or_else(|| bins.iter().collect()) {
            let mut c = cmd(b);
            // un Tesseract livré garde ses langues à côté de lui : on le lui dit
            if let Some(td) = std::path::Path::new(b).parent().map(|p| p.join("tessdata")).filter(|p| p.is_dir()) { c.env("TESSDATA_PREFIX", td); }
            if let Ok(o) = c.arg(&img).arg("stdout").args(["-l", lang, "--psm", "11"]).output() { bin = Some(b); out = Some(o); break; }
        }
        let Some(o) = out else { let _ = std::fs::remove_dir_all(&dir); return Ok(Read { available: false, items: vec![] }); };
        if !o.status.success() { let e = String::from_utf8_lossy(&o.stderr).to_string(); let _ = std::fs::remove_dir_all(&dir); return Err(format!("Tesseract a échoué (langue « {lang} » installée ?) : {}", e.trim().chars().take(200).collect::<String>())); }
        let text = clean(&String::from_utf8_lossy(&o.stdout));
        if !text.is_empty() { items.push(Seen { t: *t, text }); }
    }
    let _ = std::fs::remove_dir_all(&dir);
    Ok(Read { available: true, items })
}

#[tauri::command(async)]
pub fn studio_ocr(root: String, rel: String, times: Option<Vec<f64>>, lang: Option<String>) -> Result<Read, String> {
    read_with(&candidates(), &root, &rel, &times.unwrap_or_default(), lang.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nettoyage() { assert_eq!(clean("  HELLO   world \n\n|\nab\nPROMO -50 %"), "HELLO world\nPROMO -50 %"); assert!(lang_ok("eng+fra") && !lang_ok("../x") && !lang_ok("e")); }
    #[test]
    fn tesseract_livre_et_ses_langues() {
        let d = std::env::temp_dir().join(format!("vh-ocrship-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(d.join("tesseract").join("tessdata")).unwrap();
        let name = if cfg!(windows) { "tesseract.exe" } else { "tesseract" };
        assert!(shipped(&[None, Some(d.clone())]).is_empty(), "rien de livré");
        std::fs::write(d.join("tesseract").join(name), b"x").unwrap();
        assert_eq!(shipped(&[None, Some(d.clone())]), vec![d.join("tesseract").join(name).to_string_lossy().to_string()]);
        std::fs::remove_dir_all(d).ok();
    }
    #[test]
    fn lecture_avec_un_programme_factice() {
        if crate::studio::studio_tools().ffmpeg.is_none() { return; }
        let d = std::env::temp_dir().join(format!("vh-ocrt-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap();
        assert!(cmd("ffmpeg").args(["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=white:s=320x180:d=4:r=10",   "-pix_fmt", "yuv420p"]).arg(d.join("r.mp4")).status().unwrap().success());
        let root = d.to_string_lossy().to_string();
        // Aucun programme : réponse « indisponible », pas une erreur.
        let r = read_with(&["/nulle/part/tesseract".into()], &root, "r.mp4", &[], None).unwrap(); assert!(!r.available && r.items.is_empty());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let fake = d.join("fake.sh"); std::fs::write(&fake, "#!/bin/sh\necho \"SOLDES  -50 %\"\necho x\necho \"lang=$4\"\necho \"data=${TESSDATA_PREFIX:-none}\"\n").unwrap();
            std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
            let bins = vec![fake.to_string_lossy().to_string()];
            let r = read_with(&bins, &root, "r.mp4", &[0.5, 2.0, 99.0], Some("fra")).unwrap();
            assert!(r.available); assert_eq!(r.items.len(), 2, "99 s est hors de la vidéo : ignoré"); assert_eq!(r.items[0].text, "SOLDES -50 %\nlang=fra\ndata=none", "pas de tessdata à côté : variable non posée");
            std::fs::create_dir_all(d.join("tessdata")).unwrap();
            let r = read_with(&bins, &root, "r.mp4", &[0.5], None).unwrap(); assert!(r.items[0].text.contains(&format!("data={}", d.join("tessdata").to_string_lossy())), "{:?}", r.items);
            let r = read_with(&bins, &root, "r.mp4", &[], Some("../x")).unwrap(); assert_eq!(r.items.len(), 8, "8 images régulières par défaut"); assert!(r.items[0].text.contains("lang=eng"), "langue invalide : retour à eng");
        }
        assert!(read_with(&[], &root, "../x.mp4", &[], None).is_err());
        std::fs::remove_dir_all(d).ok();
    }
}
