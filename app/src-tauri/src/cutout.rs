//! Détourage par ffmpeg, sans modèle ni GPU : un fond uni (écran vert, mur, ciel de studio) ou un fond connu (photo du même cadre sans le sujet).
//! Écrit un PNG à fond transparent dans le dossier du Studio, prêt pour `photo_parallax`. Pour un fond quelconque, il faut un modèle (tâche `decoupe`).

use serde::Serialize;
use std::process::Stdio;

#[derive(Serialize, Debug, PartialEq)]
pub struct Cutout {
    pub out: String,
    pub width: u32,
    pub height: u32,
    /// Couleur de fond retirée (mode `key`), `#rrggbb`.
    pub color: Option<String>,
    /// Part de l'image qui reste opaque (0..1).
    pub kept: f64,
}

fn ff(args: &[&str], files_in: &[&std::path::Path]) -> Result<Vec<u8>, String> {
    let mut c = crate::studio::cmd("ffmpeg");
    c.args(["-v", "error", "-y"]);
    for f in files_in { c.arg("-i").arg(f); }
    let o = c.args(args).stdout(Stdio::piped()).stderr(Stdio::piped()).output().map_err(|e| format!("ffmpeg introuvable : {e}"))?;
    if !o.status.success() { return Err(format!("ffmpeg a échoué : {}", String::from_utf8_lossy(&o.stderr).lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").trim())); }
    Ok(o.stdout)
}

pub fn parse_color(s: &str) -> Option<(u8, u8, u8)> {
    let h = s.trim().trim_start_matches('#').trim_start_matches("0x");
    if h.len() != 6 || !h.chars().all(|c| c.is_ascii_hexdigit()) { return None; }
    let v = u32::from_str_radix(h, 16).ok()?;
    Some(((v >> 16) as u8, (v >> 8) as u8, v as u8))
}
/// Couleur du fond d'après les quatre coins : ils doivent s'accorder, sinon le fond n'est pas uni.
pub fn background_of(corners: &[(u8, u8, u8)]) -> Result<(u8, u8, u8), String> {
    if corners.is_empty() { return Err("aucun coin lu".into()); }
    for ch in 0..3 {
        let v: Vec<i32> = corners.iter().map(|c| [c.0, c.1, c.2][ch] as i32).collect();
        if v.iter().max().unwrap() - v.iter().min().unwrap() > 48 { return Err("Le fond n'est pas uni (les quatre coins n'ont pas la même couleur) : donne la couleur à retirer, ou une photo du fond seul (plate).".into()); }
    }
    let m = |ch: usize| (corners.iter().map(|c| [c.0, c.1, c.2][ch] as u32).sum::<u32>() / corners.len() as u32) as u8;
    Ok((m(0), m(1), m(2)))
}
fn hex((r, g, b): (u8, u8, u8)) -> String { format!("#{r:02x}{g:02x}{b:02x}") }

fn corner(src: &std::path::Path, x: &str, y: &str) -> Result<(u8, u8, u8), String> {
    let b = ff(&["-vf", &format!("crop=iw/20:ih/20:{x}:{y},scale=1:1:flags=area,format=rgb24"), "-frames:v", "1", "-f", "rawvideo", "-"], &[src])?;
    if b.len() < 3 { return Err("image illisible".into()); }
    Ok((b[0], b[1], b[2]))
}

/// Chemin de sortie : même dossier, `<nom>-detoure.png`, sauf demande contraire (toujours un PNG, toujours dans le dossier du Studio).
pub fn out_path(root: &str, rel: &str, out: Option<&str>) -> Result<(String, std::path::PathBuf), String> {
    let name = match out.filter(|o| !o.trim().is_empty()) {
        Some(o) => o.replace('\\', "/"),
        None => { let stem = rel.rsplit_once('.').map(|x| x.0).unwrap_or(rel); format!("{stem}-detoure.png") }
    };
    if name.starts_with('/') || name.contains(':') || name.split('/').any(|p| p == ".." || p.is_empty()) || !name.to_ascii_lowercase().ends_with(".png") { return Err(format!("Sortie refusée : {name} (un chemin du Studio, en .png)")); }
    Ok((name.clone(), std::path::Path::new(root).join(&name)))
}

#[allow(clippy::too_many_arguments)]
pub fn cut(root: &str, rel: &str, out: Option<&str>, mode: &str, color: Option<&str>, similarity: f64, blend: f64, feather: f64, plate: Option<&str>, bx: Option<[f64; 4]>) -> Result<Cutout, String> {
    let src = crate::studio::safe_join(root, rel)?;
    let p = crate::studio::studio_probe(root.to_string(), rel.to_string())?;
    if p.width == 0 { return Err("Ce fichier n'a pas d'image.".into()); }
    let (name, dest) = out_path(root, rel, out)?;
    if let Some(d) = dest.parent() { std::fs::create_dir_all(d).map_err(|e| e.to_string())?; }
    let sim = similarity.clamp(0.01, 0.6); let bl = blend.clamp(0.0, 0.5); let fe = feather.clamp(0.0, 8.0);
    let soft = if fe > 0.0 { format!(",gblur=sigma={fe}") } else { String::new() };
    let mut used = None;
    let dest_s = dest.to_string_lossy().to_string();
    match mode {
        "key" | "" => {
            let bg = match color.filter(|c| !c.trim().is_empty() && *c != "auto") {
                Some(c) => parse_color(c).ok_or_else(|| format!("Couleur illisible : {c} (attendu #rrggbb ou auto)"))?,
                None => background_of(&[corner(&src, "0", "0")?, corner(&src, "iw-iw/20", "0")?, corner(&src, "0", "ih-ih/20")?, corner(&src, "iw-iw/20", "ih-ih/20")?])?,
            };
            used = Some(hex(bg));
            // Le masque vient du retrait de la couleur ; une érosion d'un pixel retire la frange du fond, puis un léger flou adoucit le bord.
            // Sur un fond vert ou bleu, la couleur du fond a déteint sur le sujet (reflet, bord) : `despill` la retire de l'image avant de poser le masque.
            let (r, gr, b) = (bg.0 as i32, bg.1 as i32, bg.2 as i32);
            let spill = if gr > r + 40 && gr > b + 40 { "despill=type=green:mix=0.5:expand=0," } else if b > r + 40 && b > gr + 40 { "despill=type=blue:mix=0.5:expand=0," } else { "" };
            let g = format!("[0:v]format=rgba,split[a][b];[a]colorkey=0x{:02x}{:02x}{:02x}:{sim}:{bl},alphaextract,erosion{soft}[m];[b]{spill}format=rgba[bd];[bd][m]alphamerge[o]", bg.0, bg.1, bg.2);
            ff(&["-filter_complex", &g, "-map", "[o]", "-frames:v", "1", &dest_s], &[&src])?;
        }
        "plate" => {
            let pl = plate.filter(|x| !x.trim().is_empty()).ok_or("Le mode plate demande `plate` : la photo du même cadre sans le sujet.")?;
            let pf = crate::studio::safe_join(root, pl)?;
            // Différence entre la photo et le fond : ce qui change est le sujet. Ouverture (bruit) puis fermeture (trous), seuil réglé par `similarity`.
            let th = (sim * 255.0 * 0.5).round() as u32;
            let g = format!("[1:v]scale={}:{},format=rgb24[pl];[0:v]format=rgb24,split[a][b];[a][pl]blend=all_mode=difference,format=gray,lut=y='if(gt(val\\,{th})\\,255\\,0)',erosion,erosion,dilation,dilation,dilation,erosion{soft}[m];[b][m]alphamerge[o]", p.width, p.height);
            ff(&["-filter_complex", &g, "-map", "[o]", "-frames:v", "1", &dest_s], &[&src, &pf])?;
        }
        "segment" => {
            // Séparation par couleurs sur une copie réduite (256 px) ; le masque est remis à la taille de l'image par ffmpeg.
            let (sw, sh) = (p.width.min(256).max(8) as usize, ((p.height as f64 * p.width.min(256).max(8) as f64 / p.width as f64).round() as usize).max(8));
            let raw = ff(&["-vf", &format!("scale={sw}:{sh}:flags=area,format=rgb24"), "-frames:v", "1", "-f", "rawvideo", "-"], &[&src])?;
            if raw.len() < sw * sh * 3 { return Err("image illisible".into()); }
            // cadre du sujet : par défaut tout sauf une marge de 6 % (le bord de l'image est du fond)
            let [fx, fy, fw, fh] = bx.unwrap_or([0.06, 0.06, 0.88, 0.88]).map(|v| v.clamp(0.0, 1.0));
            let (x0, y0) = ((fx * sw as f64) as usize, (fy * sh as f64) as usize);
            let (x1, y1) = ((((fx + fw) * sw as f64).ceil() as usize).min(sw), (((fy + fh) * sh as f64).ceil() as usize).min(sh));
            if x1 <= x0 + 2 || y1 <= y0 + 2 { return Err("Cadre du sujet trop petit.".into()); }
            let mask = crate::segment::segment(&raw[..sw * sh * 3], sw, sh, (x0, y0, x1, y1));
            let tmp = std::env::temp_dir().join(format!("vh-mask-{}-{}.raw", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
            std::fs::write(&tmp, mask.iter().map(|b| if *b { 255u8 } else { 0 }).collect::<Vec<u8>>()).map_err(|e| e.to_string())?;
            let g = format!("[0:v]format=rgba[b];[1:v]format=gray,scale={}:{}:flags=bicubic,gblur=sigma={}[m];[b][m]alphamerge[o]", p.width, p.height, (fe + (p.width as f64 / sw as f64) * 0.5).max(1.0));
            let mut c = crate::studio::cmd("ffmpeg");
            c.args(["-v", "error", "-y", "-i"]).arg(&src).args(["-f", "rawvideo", "-pixel_format", "gray", "-video_size", &format!("{sw}x{sh}"), "-i"]).arg(&tmp).args(["-filter_complex", &g, "-map", "[o]", "-frames:v", "1", &dest_s]);
            let o = c.stdout(Stdio::null()).stderr(Stdio::piped()).output().map_err(|e| format!("ffmpeg introuvable : {e}"));
            let _ = std::fs::remove_file(&tmp);
            let o = o?; if !o.status.success() { return Err(format!("ffmpeg a échoué : {}", String::from_utf8_lossy(&o.stderr).lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").trim())); }
        }
        m => return Err(format!("Mode inconnu : {m} (key, plate ou segment)")),
    }
    // Part opaque : un détourage qui garde tout ou presque rien est probablement raté.
    let a = ff(&["-vf", "alphaextract,scale=64:-1:flags=area,format=gray", "-frames:v", "1", "-f", "rawvideo", "-"], &[&dest])?;
    let kept = if a.is_empty() { 0.0 } else { ((a.iter().map(|v| *v as f64).sum::<f64>() / a.len() as f64 / 255.0) * 1000.0).round() / 1000.0 };
    Ok(Cutout { out: name, width: p.width, height: p.height, color: used, kept })
}

#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn studio_cutout(root: String, rel: String, out: Option<String>, mode: Option<String>, color: Option<String>, similarity: Option<f64>, blend: Option<f64>, feather: Option<f64>, plate: Option<String>, bx: Option<[f64; 4]>) -> Result<Cutout, String> {
    cut(&root, &rel, out.as_deref(), mode.as_deref().unwrap_or("key"), color.as_deref(), similarity.unwrap_or(0.18), blend.unwrap_or(0.08), feather.unwrap_or(0.8), plate.as_deref(), bx)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn have() -> bool { crate::studio::cmd("ffmpeg").arg("-version").output().map(|o| o.status.success()).unwrap_or(false) }
    fn alpha_at(png: &std::path::Path, x: u32, y: u32) -> u8 {
        let b = ff(&["-vf", &format!("alphaextract,crop=1:1:{x}:{y},format=gray"), "-frames:v", "1", "-f", "rawvideo", "-"], &[png]).unwrap(); b[0]
    }
    #[test]
    fn couleurs_et_fond() {
        assert_eq!(parse_color("#00ff80"), Some((0, 255, 128))); assert_eq!(parse_color("0x102030"), Some((16, 32, 48))); assert_eq!(parse_color("vert"), None);
        assert_eq!(background_of(&[(0, 200, 0), (4, 204, 2), (2, 198, 0)]).unwrap(), (2, 200, 0));
        assert!(background_of(&[(0, 200, 0), (250, 20, 20)]).is_err());
        assert!(out_path("/r", "a/b.jpg", None).unwrap().0 == "a/b-detoure.png");
        assert!(out_path("/r", "a.jpg", Some("../x.png")).is_err()); assert!(out_path("/r", "a.jpg", Some("x.jpg")).is_err());
    }
    #[test]
    fn detoure_un_carre_rouge_sur_fond_vert_et_sur_fond_connu() {
        if !have() { return; }
        let dir = std::env::temp_dir().join(format!("cut{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        let mk = |name: &str, vf: &str| assert!(crate::studio::cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x00c800:s=320x240:d=1", "-vf", vf, "-frames:v", "1", name]).current_dir(&dir).status().unwrap().success());
        mk("fond.png", "format=rgb24");
        mk("scene.png", "drawbox=x=110:y=70:w=100:h=100:color=red:t=fill");
        let root = dir.to_string_lossy().to_string();
        let r = cut(&root, "scene.png", None, "key", None, 0.18, 0.08, 0.8, None, None).unwrap();
        assert_eq!(r.out, "scene-detoure.png"); assert!(matches!(r.color.as_deref(), Some("#00c800" | "#00c700" | "#00c900")), "{:?}", r.color);
        let png = dir.join(&r.out);
        assert_eq!(alpha_at(&png, 5, 5), 0, "le fond est transparent"); assert!(alpha_at(&png, 160, 120) > 250, "le sujet reste opaque");
        assert!(r.kept > 0.12 && r.kept < 0.25, "100x100 sur 320x240 ≈ 13 % : {}", r.kept);
        let r2 = cut(&root, "scene.png", Some("sujet.png"), "plate", None, 0.2, 0.0, 0.5, Some("fond.png"), None).unwrap();
        let p2 = dir.join(&r2.out);
        assert_eq!(alpha_at(&p2, 5, 5), 0); assert!(alpha_at(&p2, 160, 120) > 250); assert!(r2.kept > 0.1 && r2.kept < 0.25, "{}", r2.kept);
        // fond en dégradé : la couleur unie ne suffit plus, la séparation par couleurs si
        assert!(crate::studio::cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "gradients=s=320x240:c0=0x2060a0:c1=0x80a0c0:x0=0:y0=0:x1=320:y1=0,drawbox=x=110:y=70:w=100:h=100:color=0xd22030:t=fill", "-frames:v", "1", "grad.png"]).current_dir(&dir).status().unwrap().success());
        let r3 = cut(&root, "grad.png", None, "segment", None, 0.18, 0.08, 0.8, None, None).unwrap();
        let p3 = dir.join(&r3.out);
        assert_eq!(alpha_at(&p3, 5, 5), 0); assert_eq!(alpha_at(&p3, 315, 235), 0); assert!(alpha_at(&p3, 160, 120) > 250); assert!(r3.kept > 0.1 && r3.kept < 0.25, "{}", r3.kept);
        assert!(cut(&root, "scene.png", None, "plate", None, 0.2, 0.0, 0.5, None, None).is_err());
        // un sujet gris teinté de vert par le fond (150, 190, 150) : une fois détouré, le vert qui a déteint est retiré
        assert!(crate::studio::cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x00c800:s=320x240:d=1", "-vf", "drawbox=x=110:y=70:w=100:h=100:color=0x96be96:t=fill", "-frames:v", "1", "teinte.png"]).current_dir(&dir).status().unwrap().success());
        let r4 = cut(&root, "teinte.png", None, "key", None, 0.18, 0.08, 0.8, None, None).unwrap();
        let px = ff(&["-vf", "crop=1:1:160:120,format=rgb24", "-frames:v", "1", "-f", "rawvideo", "-"], &[&dir.join(&r4.out)]).unwrap();
        assert!(alpha_at(&dir.join(&r4.out), 160, 120) > 250, "le sujet teinté reste opaque");
        assert!((px[1] as i32 - px[0] as i32).abs() < 12, "le vert du fond est retiré du sujet : ({}, {}, {})", px[0], px[1], px[2]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
