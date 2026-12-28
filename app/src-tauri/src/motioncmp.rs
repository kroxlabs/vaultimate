//! Compare le mouvement de deux vidéos du dossier, image par image : une référence et ce qu'on en a refait.
//! Idée reprise de la méthode « reanimate » (MIT) : mesurer au lieu de dire « ça a l'air pareil ». Tout est calculé ici ; ffmpeg décode et dessine la planche.
use serde::Serialize;
use std::io::Read;
use std::path::Path;
use std::process::Stdio;

const W: usize = 96;
const MAX_SECONDS: f64 = 20.0;
const COLUMNS: usize = 8;

#[derive(Serialize, Debug)]
pub struct Off { pub t: f64, pub mismatch: f64 }
#[derive(Serialize, Debug)]
pub struct Compared {
    pub seconds: f64, pub fps: f64,
    /// décalage de la copie : positif = elle bouge en retard sur la référence
    pub late: f64,
    /// -1 à 1 : les deux bougent-elles aux mêmes instants, une fois le décalage retiré
    pub rhythm: f64,
    /// quantité de mouvement de la copie, 1 = comme la référence
    pub amount: f64,
    /// écart moyen des images, 0 à 100 %, une fois le décalage retiré
    pub mismatch: f64,
    pub worst: Vec<Off>,
    /// mouvement par quart de seconde (0 à 1, par rapport au plus fort de la référence)
    pub reference: Vec<f64>, pub copy: Vec<f64>,
    pub sheet: String,
}

fn frames(f: &Path, from: f64, seconds: f64, fps: f64, h: usize) -> Result<Vec<Vec<u8>>, String> {
    let mut ch = crate::studio::cmd("ffmpeg").args(["-v", "error", "-ss", &format!("{from:.3}"), "-t", &format!("{seconds:.3}"), "-i"]).arg(f)
        .args(["-an", "-map", "0:v:0", "-vf", &format!("fps={fps},scale={W}:{h}:flags=area,format=gray"), "-f", "rawvideo", "-"]).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|_| "ffmpeg est introuvable.".to_string())?;
    let mut raw = Vec::new(); ch.stdout.take().unwrap().read_to_end(&mut raw).map_err(|e| e.to_string())?; let _ = ch.wait();
    let out: Vec<Vec<u8>> = raw.chunks_exact(W * h).map(<[u8]>::to_vec).collect();
    if out.len() < 4 { return Err(format!("Rien à comparer dans « {} » à cet endroit.", f.file_name().map(|n| n.to_string_lossy()).unwrap_or_default())); } Ok(out)
}
fn gap(a: &[u8], b: &[u8]) -> f64 { a.iter().zip(b).map(|(x, y)| x.abs_diff(*y) as f64).sum::<f64>() / a.len() as f64 / 255.0 }
fn moves(v: &[Vec<u8>]) -> Vec<f64> { v.windows(2).map(|w| gap(&w[0], &w[1])).collect() }

/// Ressemblance de deux courbes quand la seconde est décalée de `d` pas.
fn alike(a: &[f64], b: &[f64], d: isize) -> f64 {
    let p: Vec<(f64, f64)> = a.iter().enumerate().filter_map(|(i, x)| b.get(usize::try_from(i as isize + d).ok()?).map(|y| (*x, *y))).collect(); if p.len() < 4 || p.len() * 2 < a.len().min(b.len()) { return -1.0; }
    let n = p.len() as f64; let (ma, mb) = (p.iter().map(|x| x.0).sum::<f64>() / n, p.iter().map(|x| x.1).sum::<f64>() / n);
    let (mut c, mut va, mut vb) = (0.0, 0.0, 0.0); for (x, y) in &p { c += (x - ma) * (y - mb); va += (x - ma).powi(2); vb += (y - mb).powi(2); }
    if va < 1e-12 && vb < 1e-12 { 1.0 } else if va < 1e-12 || vb < 1e-12 { 0.0 } else { c / (va * vb).sqrt() }
}
/// Le décalage qui fait bouger les deux ensemble (1 s au plus) ; à égalité, le plus petit.
fn shift(a: &[f64], b: &[f64], fps: f64) -> (isize, f64) {
    let m = fps.round() as isize; let mut best = (0, alike(a, b, 0));
    for k in 1..=m { for d in [k, -k] { let v = alike(a, b, d); if v > best.1 + 0.01 { best = (d, v); } } } best
}
fn r(x: f64, k: f64) -> f64 { (x * k).round() / k }

#[allow(clippy::too_many_arguments)]
pub fn compare(root: &str, reference: &str, copy: &str, reference_from: f64, copy_from: f64, seconds: Option<f64>, fps: f64) -> Result<Compared, String> {
    let (fa, fb) = (crate::studio::safe_join(root, reference)?, crate::studio::safe_join(root, copy)?);
    let (pa, pb) = (crate::studio::studio_probe(root.into(), reference.into())?, crate::studio::studio_probe(root.into(), copy.into())?);
    let (a0, b0) = (reference_from.max(0.0), copy_from.max(0.0)); let room = (pa.duration - a0).min(pb.duration - b0);
    let seconds = seconds.filter(|s| s.is_finite()).unwrap_or(room).min(room).min(MAX_SECONDS); if seconds < 0.4 { return Err("Il faut au moins 0,4 s commune aux deux vidéos (duration, from).".into()); }
    let fps = if fps.is_finite() { fps.clamp(8.0, 30.0) } else { 24.0 };
    let h = ((W as f64 * pa.height as f64 / pa.width.max(1) as f64 / 2.0).round() as usize * 2).clamp(16, 240);
    let (a, b) = (frames(&fa, a0, seconds, fps, h)?, frames(&fb, b0, seconds, fps, h)?);
    let (ma, mb) = (moves(&a), moves(&b)); let (d, rhythm) = shift(&ma, &mb, fps);
    let pairs: Vec<(usize, f64)> = (0..a.len()).filter_map(|i| b.get(usize::try_from(i as isize + d).ok()?).map(|y| (i, gap(&a[i], y)))).collect();
    let mismatch = pairs.iter().map(|p| p.1).sum::<f64>() / pairs.len().max(1) as f64;
    // les pires instants, un par demi-seconde
    let mut order = pairs.clone(); order.sort_by(|x, y| y.1.total_cmp(&x.1)); let mut worst: Vec<Off> = Vec::new();
    for (i, v) in order { let t = i as f64 / fps; if worst.len() < 5 && v > 0.02 && worst.iter().all(|w| (w.t - t).abs() >= 0.5) { worst.push(Off { t: r(t + a0, 100.0), mismatch: r(v * 100.0, 10.0) }); } }
    let (sa, sb) = (ma.iter().sum::<f64>(), mb.iter().sum::<f64>()); let bin = (fps / 4.0).round().max(1.0) as usize;
    let fold = |v: &[f64]| -> Vec<f64> { v.chunks(bin).map(|c| c.iter().sum::<f64>() / c.len() as f64).collect() }; let (ca, cb) = (fold(&ma), fold(&mb)); let top = ca.iter().cloned().fold(1e-9, f64::max);
    // planche : la référence en haut, la copie en dessous, aux mêmes instants
    let dir = Path::new(root).join("rendus"); std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?; let mut png = dir.join("comparaison.png"); let mut n = 2; while png.exists() { png = dir.join(format!("comparaison-{n}.png")); n += 1; }
    let late = d as f64 / fps; let row = |i: usize, w: usize, h: usize| format!("[{i}:v:0]fps={},scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,tile={COLUMNS}x1:padding=4:color=0x808080", COLUMNS as f64 / seconds);
    let (tw, th) = (180usize, ((180 * h / W) / 2 * 2).max(60));
    let o = crate::studio::cmd("ffmpeg").args(["-v", "error", "-y", "-ss", &format!("{a0:.3}"), "-t", &format!("{seconds:.3}"), "-i"]).arg(&fa).args(["-ss", &format!("{:.3}", (b0 + late).max(0.0)), "-t", &format!("{seconds:.3}"), "-i"]).arg(&fb)
        .args(["-filter_complex", &format!("{},pad=iw:ih+6:0:0:0x808080[a];{}[b];[a][b]vstack[o]", row(0, tw, th), row(1, tw, th)), "-map", "[o]", "-frames:v", "1"]).arg(&png).output().map_err(|e| e.to_string())?;
    if !o.status.success() { return Err(format!("Planche impossible : {}", String::from_utf8_lossy(&o.stderr).trim())); }
    Ok(Compared { seconds: r(seconds, 100.0), fps, late: r(late, 1000.0), rhythm: r(rhythm, 100.0), amount: r(if sa > 1e-9 { sb / sa } else { 1.0 }, 100.0), mismatch: r(mismatch * 100.0, 10.0), worst, reference: ca.iter().map(|v| r(v / top, 100.0)).collect(), copy: cb.iter().map(|v| r(v / top, 100.0)).collect(), sheet: format!("rendus/{}", png.file_name().unwrap().to_string_lossy()) })
}

#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn studio_motion_compare(root: String, reference: String, copy: String, reference_from: Option<f64>, copy_from: Option<f64>, seconds: Option<f64>, fps: Option<f64>) -> Result<Compared, String> {
    compare(&root, &reference, &copy, reference_from.unwrap_or(0.0), copy_from.unwrap_or(0.0), seconds, fps.unwrap_or(24.0))
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Un carré blanc qui traverse l'image entre `t0` et `t0 + d`.
    fn slide(dir: &Path, name: &str, t0: f64, d: f64) {
        let x = format!("if(lt(t\\,{t0})\\,0\\,min(240\\,240*(t-{t0})/{d}))");
        assert!(crate::studio::cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=black:s=320x180:r=30:d=3", "-f", "lavfi", "-i", "color=white:s=80x80:r=30:d=3", "-filter_complex", &format!("[0][1]overlay=x='{x}':y=50"), "-pix_fmt", "yuv420p", name]).current_dir(dir).status().unwrap().success());
    }
    #[test]
    fn mesure_le_retard_et_la_duree_d_un_mouvement() {
        if crate::studio::studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("vh-motion-{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap(); let root = dir.to_string_lossy().to_string();
        slide(&dir, "ref.mp4", 0.5, 0.5); slide(&dir, "tard.mp4", 0.8, 0.5); slide(&dir, "lent.mp4", 0.5, 2.0);
        let same = compare(&root, "ref.mp4", "ref.mp4", 0.0, 0.0, None, 30.0).unwrap(); assert!(same.late == 0.0 && same.rhythm > 0.99 && same.mismatch < 0.1 && same.worst.is_empty(), "{same:?}"); assert!(dir.join(&same.sheet).exists());
        let late = compare(&root, "ref.mp4", "tard.mp4", 0.0, 0.0, None, 30.0).unwrap(); assert!((late.late - 0.3).abs() < 0.04 && late.rhythm > 0.9 && late.mismatch < 1.0, "{late:?}");
        let slow = compare(&root, "ref.mp4", "lent.mp4", 0.0, 0.0, None, 30.0).unwrap(); assert!(slow.rhythm < 0.7 && slow.mismatch > 2.0 && !slow.worst.is_empty(), "{slow:?}");
        assert!(compare(&root, "ref.mp4", "../x.mp4", 0.0, 0.0, None, 24.0).is_err()); assert!(compare(&root, "ref.mp4", "ref.mp4", 2.9, 0.0, None, 24.0).is_err());
        std::fs::remove_dir_all(dir).ok();
    }
}
