//! Recadrage vertical automatique (lot 6) : où regarder dans une vidéo large pour la mettre en 9:16.
//! On cherche d'abord un visage (détecteur maison, `face.rs`, sans modèle) ; sans visage convaincant, on suit ce qui bouge et ce qui a du détail, mesurés par ffmpeg sur de petites images grises.
//! Le résultat est une piste d'intérêt (x, y de 0 à 1) toutes les demi-secondes ; l'interface en fait des recadrages par morceaux. L'humain vérifie à l'image.

use serde::Serialize;
use std::io::Read;
use std::process::Stdio;

const W: usize = 64;
const H: usize = 36;
const HZ: f64 = 2.0;
const FACE_W: usize = 128;
const FACE_H: usize = 72;
/// Sous cette part d'images avec visage, on ne se fie pas au détecteur.
const MIN_FACE_SHARE: f64 = 0.2;

#[derive(Serialize, Debug, PartialEq)]
pub struct Interest {
    /// (instant en secondes, x, y) : le centre d'intérêt, de 0 (gauche, haut) à 1 (droite, bas), lissé.
    pub track: Vec<(f64, f64, f64)>,
    pub width: u32,
    pub height: u32,
    pub duration: f64,
    /// Part des images où quelque chose ressortait nettement (0 à 1) : bas = scène uniforme, le centre est le meilleur choix.
    pub contrast: f64,
    /// Part des images où un visage a été trouvé (0 à 1) : sous 0,2 le visage est ignoré et le centre vient du mouvement.
    pub faces: f64,
}

fn r3(x: f64) -> f64 { (x * 1000.0).round() / 1000.0 }

/// Centre d'intérêt d'une image 64 × 36 (gris) : poids = détail local + mouvement depuis l'image d'avant. Rend (x, y, netteté du pic).
pub fn centroid(cur: &[u8], prev: Option<&[u8]>) -> (f64, f64, f64) {
    let (mut sw, mut sx, mut sy) = (0.0, 0.0, 0.0);
    for y in 1..H - 1 { for x in 1..W - 1 {
        let i = y * W + x;
        let g = (cur[i + 1] as f64 - cur[i - 1] as f64).abs() + (cur[i + W] as f64 - cur[i - W] as f64).abs();
        let m = prev.map(|p| (cur[i] as f64 - p[i] as f64).abs()).unwrap_or(0.0);
        let w = (g * 0.5 + m * 2.0 - 6.0).max(0.0); // sous 6 : bruit
        sw += w; sx += w * x as f64; sy += w * y as f64;
    } }
    if sw < 40.0 { return (0.5, 0.5, 0.0); }
    ((sx / sw + 0.5) / W as f64, (sy / sw + 0.5) / H as f64, 1.0)
}

/// Lisse la piste : médiane sur 5 valeurs (les à-coups d'une image), puis moyenne glissante sur 5 : la caméra ne saute pas.
pub fn smooth(v: &[f64]) -> Vec<f64> {
    let med: Vec<f64> = (0..v.len()).map(|i| { let mut w: Vec<f64> = v[i.saturating_sub(2)..(i + 3).min(v.len())].to_vec(); w.sort_by(|a, b| a.partial_cmp(b).unwrap()); w[w.len() / 2] }).collect();
    (0..med.len()).map(|i| { let s = &med[i.saturating_sub(2)..(i + 3).min(med.len())]; s.iter().sum::<f64>() / s.len() as f64 }).collect()
}

/// Un visage (centre x, y) ou rien pour chaque image échantillonnée aux mêmes instants que `scan`.
fn scan_faces(file: &std::path::Path, a: f64, b: f64) -> Vec<Option<(f64, f64)>> {
    let Ok(mut child) = crate::studio::cmd("ffmpeg").args(["-v", "error", "-ss", &format!("{a}"), "-t", &format!("{}", b - a), "-i"]).arg(file)
        .args(["-an", "-map", "0:v:0", "-vf", &format!("fps={HZ},scale={FACE_W}:{FACE_H}:flags=area,format=rgb24"), "-f", "rawvideo", "-"])
        .stdout(Stdio::piped()).stderr(Stdio::piped()).spawn() else { return vec![] };
    let mut raw = Vec::new();
    if child.stdout.take().map(|mut s| s.read_to_end(&mut raw)).is_none_or(|r| r.is_err()) { return vec![]; }
    if !child.wait().is_ok_and(|s| s.success()) { return vec![]; }
    raw.chunks_exact(FACE_W * FACE_H * 3).map(|f| crate::face::detect(f, FACE_W, FACE_H).map(|face| (face.x, face.y))).collect()
}

pub fn scan(root: &str, rel: &str, from: f64, to: f64) -> Result<Interest, String> {
    let f = crate::studio::safe_join(root, rel)?;
    let p = crate::studio::studio_probe(root.to_string(), rel.to_string())?;
    if !p.video { return Err("Ce fichier n'a pas d'image.".into()); }
    let a = from.max(0.0).min(p.duration);
    let b = to.min(p.duration).min(a + 900.0);
    if b - a < 1.0 { return Err("Il faut au moins 1 seconde d'image (from < to).".into()); }
    let mut ch = crate::studio::cmd("ffmpeg").args(["-v", "error", "-ss", &format!("{a}"), "-t", &format!("{}", b - a), "-i"]).arg(&f)
        .args(["-an", "-map", "0:v:0", "-vf", &format!("fps={HZ},scale={W}:{H}:flags=area,format=gray"), "-f", "rawvideo", "-"])
        .stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|_| "ffmpeg introuvable : installe ffmpeg et relance Vaultimate".to_string())?;
    let mut raw = Vec::new(); ch.stdout.take().unwrap().read_to_end(&mut raw).map_err(|e| e.to_string())?;
    if !ch.wait().map_err(|e| e.to_string())?.success() || raw.len() < W * H * 2 { return Err("Image illisible.".into()); }
    let frames: Vec<&[u8]> = raw.chunks_exact(W * H).collect();
    let (mut xs, mut ys, mut hits) = (vec![], vec![], 0usize);
    for (i, fr) in frames.iter().enumerate() {
        let (x, y, k) = centroid(fr, if i > 0 { Some(frames[i - 1]) } else { None });
        xs.push(x); ys.push(y); if k > 0.0 { hits += 1; }
    }
    let faces = scan_faces(&f, a, b);
    let face_hits = if faces.len() == frames.len() { faces.iter().flatten().count() } else { 0 };
    let face_share = face_hits as f64 / frames.len() as f64;
    if face_share >= MIN_FACE_SHARE {
        // un visage trouvé gagne ; entre deux images sans visage on garde le dernier connu (la caméra ne repart pas vers le mouvement)
        let mut last = None;
        for (i, face) in faces.iter().enumerate() {
            last = face.or(last);
            if let Some((fx, fy)) = last { xs[i] = fx; ys[i] = fy; }
        }
        hits = frames.len();
    }
    let (sx, sy) = (smooth(&xs), smooth(&ys));
    let track = (0..frames.len()).map(|i| (r3(a + i as f64 / HZ), r3(sx[i]), r3(sy[i]))).collect();
    Ok(Interest { track, width: p.width, height: p.height, duration: r3(p.duration), contrast: r3(hits as f64 / frames.len() as f64), faces: r3(face_share) })
}

#[tauri::command(async)]
pub fn studio_reframe_scan(root: String, rel: String, from: Option<f64>, to: Option<f64>) -> Result<Interest, String> {
    scan(&root, &rel, from.unwrap_or(0.0), to.unwrap_or(f64::MAX))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn image(box_x: usize) -> Vec<u8> {
        let mut v = vec![60u8; W * H];
        for y in 10..26 { for x in box_x..box_x + 8 { v[y * W + x] = if (x + y) % 2 == 0 { 230 } else { 20 }; } }
        v
    }

    #[test]
    fn le_centre_suit_ce_qui_a_du_detail_et_bouge() {
        let (x, y, k) = centroid(&image(8), None);
        assert!(x < 0.3 && (y - 0.5).abs() < 0.1 && k > 0.0, "{x} {y}");
        let (x2, _, _) = centroid(&image(48), Some(&image(40)));
        assert!(x2 > 0.7, "{x2}");
        assert_eq!(centroid(&vec![90u8; W * H], None), (0.5, 0.5, 0.0), "image uniforme : le centre");
    }

    #[test]
    fn le_lissage_retire_les_a_coups() {
        let s = smooth(&[0.2, 0.2, 0.9, 0.2, 0.2, 0.2, 0.2]);
        assert!(s.iter().all(|v| *v < 0.3), "{s:?}");
        let ramp = smooth(&[0.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6]);
        assert!(ramp[5] > ramp[2]);
    }

    #[test]
    fn suit_un_carre_qui_traverse_une_video() {
        if crate::studio::studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("reframe{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        // fond uni, mire en mouvement : un carré de damier qui va de la gauche vers la droite en 6 s
        let ok = crate::studio::cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x3c3c3c:s=640x360:d=6:r=10", "-f", "lavfi", "-i", "testsrc2=s=80x80:d=6:r=10", "-filter_complex", "[0][1]overlay=x='t*90':y=140", "-pix_fmt", "yuv420p", "clip.mp4"]).current_dir(&dir).status().unwrap().success();
        assert!(ok);
        let r = scan(dir.to_str().unwrap(), "clip.mp4", 0.0, 6.0).unwrap();
        assert!(r.track.len() >= 10, "{r:?}");
        let (first, last) = (r.track[1].1, r.track[r.track.len() - 2].1);
        assert!(last > first + 0.25, "le centre doit aller vers la droite : {first} -> {last}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn suit_un_visage_ovale_qui_traverse_une_video_meme_sans_mouvement_net() {
        if crate::studio::studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("reframe-face{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        // fond bleu-gris, ovale couleur peau (80 x 100) qui va de la gauche vers la droite
        let graph = "[1:v]format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(pow((X-40)/40,2)+pow((Y-50)/50,2),1),255,0)'[face];[0:v][face]overlay=x='20+t*90':y=60";
        let ok = crate::studio::cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x465a8c:s=640x360:d=6:r=10", "-f", "lavfi", "-i", "color=c=0xE0AC82:s=80x100:d=6:r=10", "-filter_complex", graph, "-pix_fmt", "yuv420p", "clip.mp4"]).current_dir(&dir).output().unwrap().status.success();
        assert!(ok);
        let r = scan(dir.to_str().unwrap(), "clip.mp4", 0.0, 6.0).unwrap();
        assert!(r.faces > 0.8, "visage trouvé presque partout : {r:?}");
        let (first, last) = (r.track[1].1, r.track[r.track.len() - 2].1);
        assert!(last > first + 0.3, "le centre doit suivre le visage vers la droite : {first} -> {last}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
