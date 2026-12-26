//! Qualité d'un rush ou d'une photo (lot 6) : ce que ffmpeg mesure sans rien écrire, sans GPU, sans OpenCV.
//! Changements de plan (`scdet`), netteté (`blurdetect`, plus c'est haut plus c'est flou), bandes noires (`cropdetect`).
//! Les décisions (couper, recadrer, écarter) restent à l'interface et à l'humain.

use serde::Serialize;
use std::process::Stdio;

#[derive(Serialize, Debug, PartialEq)]
pub struct Bars { pub w: u32, pub h: u32, pub x: u32, pub y: u32 }

#[derive(Serialize, Debug, PartialEq)]
pub struct Quality {
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    /// Instants (secondes) où l'image change de plan, avec la force du changement.
    pub scenes: Vec<(f64, f64)>,
    /// Flou moyen de l'image (`blurdetect`) : plus c'est haut, plus c'est flou. Absent pour un fichier sans image.
    pub blur: Option<f64>,
    /// Zone utile quand l'image a des bandes noires ; absent quand elle remplit le cadre.
    pub bars: Option<Bars>,
}

fn r2(x: f64) -> f64 { (x * 100.0).round() / 100.0 }
fn num_after(line: &str, key: &str) -> Option<f64> {
    let i = line.find(key)?;
    line[i + key.len()..].trim_start_matches([':', ' ']).split(|c: char| c == ',' || c.is_whitespace()).next()?.parse().ok()
}

pub fn parse_scenes(log: &str) -> Vec<(f64, f64)> {
    log.lines().filter_map(|l| Some((r2(num_after(l, "lavfi.scd.time")?), r2(num_after(l, "lavfi.scd.score")?)))).collect()
}
pub fn parse_blur(log: &str) -> Option<f64> { log.lines().filter_map(|l| num_after(l, "blur mean")).last().map(r2) }
/// Dernière zone proposée par `cropdetect` (la plus fiable : il affine au fil des images). `None` si elle égale le cadre.
pub fn parse_bars(log: &str, w: u32, h: u32) -> Option<Bars> {
    let l = log.lines().filter(|l| l.contains("crop=")).last()?;
    let v: Vec<u32> = l[l.rfind("crop=")? + 5..].split_whitespace().next()?.split(':').filter_map(|x| x.parse().ok()).collect();
    if v.len() != 4 { return None; }
    let (cw, ch, x, y) = (v[0], v[1], v[2], v[3]);
    // Moins de 2 % de bande de chaque côté : du bruit, pas une vraie bande.
    if cw + w / 50 >= w && ch + h / 50 >= h { return None; }
    Some(Bars { w: cw, h: ch, x, y })
}

fn run(f: &std::path::Path, vf: &str) -> Result<String, String> {
    let o = crate::studio::cmd("ffmpeg").args(["-hide_banner", "-nostats", "-loglevel", "info", "-i"]).arg(f).args(["-map", "0:v:0", "-an", "-vf", vf, "-f", "null", "-"])
        .stdout(Stdio::null()).stderr(Stdio::piped()).output().map_err(|e| format!("ffmpeg introuvable : {e}"))?;
    if !o.status.success() { return Err(format!("ffmpeg a échoué : {}", String::from_utf8_lossy(&o.stderr).lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").trim())); }
    Ok(String::from_utf8_lossy(&o.stderr).to_string())
}

pub fn scan(root: &str, rel: &str, threshold: f64) -> Result<Quality, String> {
    let f = crate::studio::safe_join(root, rel)?;
    let p = crate::studio::studio_probe(root.to_string(), rel.to_string())?;
    if !p.video { return Err("Ce fichier n'a pas d'image à mesurer.".into()); }
    let t = threshold.clamp(2.0, 60.0);
    let scenes = if p.duration > 0.5 { parse_scenes(&run(&f, &format!("scale=320:-2,scdet=threshold={t}"))?) } else { Vec::new() };
    let blur = parse_blur(&run(&f, "blurdetect")?);
    let bars = parse_bars(&run(&f, "cropdetect=limit=24:round=2")?, p.width, p.height);
    Ok(Quality { duration: r2(p.duration), width: p.width, height: p.height, scenes, blur, bars })
}

#[tauri::command(async)]
pub fn studio_quality_scan(root: String, rel: String, threshold: Option<f64>) -> Result<Quality, String> {
    scan(&root, &rel, threshold.unwrap_or(10.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lit_les_lignes_de_ffmpeg() {
        let sc = "[Parsed_scdet_1 @ 0x1] lavfi.scd.score: 16.635, lavfi.scd.time: 2\n[Parsed_scdet_1 @ 0x1] lavfi.scd.score: 40.1, lavfi.scd.time: 7.5\nbruit";
        assert_eq!(parse_scenes(sc), vec![(2.0, 16.64), (7.5, 40.1)]);
        assert_eq!(parse_blur("[Parsed_blurdetect_0 @ 0x2] blur mean: 4.2798559\n"), Some(4.28));
        assert_eq!(parse_blur("rien"), None);
        let cr = "[Parsed_cropdetect_0 @ 0x3] x1:0 x2:319 y1:40 y2:279 w:320 h:240 x:0 y:40 pts:5 t:3.9 limit:24.0 crop=320:240:0:40\n";
        assert_eq!(parse_bars(cr, 320, 320), Some(Bars { w: 320, h: 240, x: 0, y: 40 }));
        assert_eq!(parse_bars("... crop=320:318:0:1\n", 320, 320), None, "bande de 1 pixel : du bruit");
        assert_eq!(parse_bars("rien", 320, 320), None);
    }

    #[test]
    fn mesure_une_video_de_synthese() {
        if crate::studio::studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("vh-quality-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        // 2 s rouge puis 2 s de mire, le tout dans un cadre 320x320 avec 40 px de bande noire en haut et en bas.
        let ok = crate::studio::cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=320x240:d=2:r=25", "-f", "lavfi", "-i", "testsrc2=s=320x240:d=2:r=25", "-filter_complex", "[0][1]concat=n=2:v=1:a=0,pad=320:320:0:40:black", "-t", "4", "clip.mp4"]).current_dir(&dir).status().unwrap().success();
        assert!(ok);
        let q = scan(dir.to_str().unwrap(), "clip.mp4", 10.0).unwrap();
        assert_eq!(q.scenes.len(), 1, "{q:?}");
        assert!((q.scenes[0].0 - 2.0).abs() < 0.2, "{q:?}");
        assert!(q.blur.is_some(), "{q:?}");
        let b = q.bars.as_ref().unwrap_or_else(|| panic!("bandes attendues : {q:?}"));
        assert!(b.h <= 242 && b.h >= 236 && b.w >= 316, "{q:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
