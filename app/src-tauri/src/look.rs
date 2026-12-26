//! Le « look » d'une vidéo en chiffres : couleurs dominantes, lumière, contraste, saturation, chaleur, mouvement.
//! ffmpeg décode en petites images (64×36, 4 par seconde, 4 minutes au plus) ; tout le calcul est fait ici.
use serde::Serialize;
use std::io::Read;
use std::process::Stdio;

pub const W: usize = 64;
pub const H: usize = 36;
const FRAME: usize = W * H * 3;
pub const FPS: f64 = 4.0;

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct Swatch { pub hex: String, pub share: f64 }
#[derive(Serialize, Debug, PartialEq)]
pub struct Look {
    pub frames: usize,
    /// luminosité moyenne 0 à 1
    pub brightness: f64,
    /// écart-type de la luminosité 0 à ~0,5
    pub contrast: f64,
    /// saturation moyenne 0 à 1
    pub saturation: f64,
    /// rouge moins bleu, -1 (froid) à 1 (chaud)
    pub warmth: f64,
    pub palette: Vec<Swatch>,
    /// agitation moyenne de l'image entre deux instants (hors coupes) 0 à 1 ; ~0,01 = plan fixe, ~0,1 = très agité
    pub motion: f64,
    /// part des instants nettement agités (> 0,06)
    pub motion_high_share: f64,
    /// instants des plus gros mouvements (hors coupes)
    pub motion_peaks: Vec<f64>,
    /// changements brusques d'image repérés par cette mesure (recoupe la détection de coupes)
    pub jumps: usize,
}

const JUMP: f64 = 0.3;
fn r3(x: f64) -> f64 { (x * 1000.0).round() / 1000.0 }

/// Calcule le look à partir d'images RGB 64×36 mises bout à bout (cadence `FPS`).
pub fn look_of(raw: &[u8]) -> Option<Look> {
    let n = raw.len() / FRAME;
    if n < 2 { return None; }
    let (mut sum_l, mut sum_l2, mut sum_s, mut sum_w, mut px) = (0.0, 0.0, 0.0, 0.0, 0.0);
    let mut bins = vec![0u32; 4096];
    let mut prev: &[u8] = &[];
    let mut diffs: Vec<(usize, f64)> = vec![];
    let mut jumps = 0usize;
    for f in 0..n {
        let fr = &raw[f * FRAME..(f + 1) * FRAME];
        for p in fr.chunks_exact(3) {
            let (r, g, b) = (p[0] as f64, p[1] as f64, p[2] as f64);
            let l = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0;
            let mx = r.max(g).max(b); let mn = r.min(g).min(b);
            sum_l += l; sum_l2 += l * l; sum_s += if mx > 0.0 { (mx - mn) / mx } else { 0.0 }; sum_w += (r - b) / 255.0; px += 1.0;
            bins[((p[0] >> 4) as usize) << 8 | ((p[1] >> 4) as usize) << 4 | (p[2] >> 4) as usize] += 1;
        }
        if !prev.is_empty() {
            // écart moyen sur les trois couleurs : un rouge qui devient bleu est une coupe même si les deux ont la même luminosité
            let d = fr.iter().zip(prev).map(|(a, b)| (*a as f64 - *b as f64).abs()).sum::<f64>() / (FRAME as f64 * 255.0);
            if d > JUMP { jumps += 1; } else { diffs.push((f, d)); }
        }
        prev = fr;
    }
    let mean = sum_l / px;
    let contrast = (sum_l2 / px - mean * mean).max(0.0).sqrt();
    // palette : les cases de 16 niveaux les plus remplies, en écartant celles trop proches d'une couleur déjà prise
    let mut order: Vec<usize> = (0..4096).filter(|i| bins[*i] > 0).collect();
    order.sort_by(|a, b| bins[*b].cmp(&bins[*a]));
    let centre = |i: usize| -> (i32, i32, i32) { (((i >> 8) & 15) as i32 * 16 + 8, ((i >> 4) & 15) as i32 * 16 + 8, (i & 15) as i32 * 16 + 8) };
    let mut palette: Vec<(usize, u32)> = vec![];
    for i in order {
        let c = centre(i);
        if palette.iter().all(|(j, _)| { let d = centre(*j); (c.0 - d.0).abs() + (c.1 - d.1).abs() + (c.2 - d.2).abs() > 72 }) { palette.push((i, bins[i])); }
        if palette.len() == 5 { break; }
    }
    // la part d'une couleur compte aussi les cases voisines qu'elle a absorbées
    let total_px = px as u32;
    let swatches: Vec<Swatch> = palette.iter().map(|(i, _)| {
        let c = centre(*i);
        let share: u32 = (0..4096).filter(|j| { let d = centre(*j); (c.0 - d.0).abs() + (c.1 - d.1).abs() + (c.2 - d.2).abs() <= 72 }).map(|j| bins[j]).sum();
        Swatch { hex: format!("#{:02x}{:02x}{:02x}", c.0.min(255), c.1.min(255), c.2.min(255)), share: r3(share as f64 / total_px as f64) }
    }).collect();
    let motion = if diffs.is_empty() { 0.0 } else { diffs.iter().map(|d| d.1).sum::<f64>() / diffs.len() as f64 };
    let high = if diffs.is_empty() { 0.0 } else { diffs.iter().filter(|d| d.1 > 0.06).count() as f64 / diffs.len() as f64 };
    let mut peaks: Vec<(usize, f64)> = diffs.clone(); peaks.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap());
    let mut pk: Vec<f64> = vec![];
    for (f, d) in peaks { if d < 0.04 { break; } let t = (f as f64 / FPS * 10.0).round() / 10.0; if pk.iter().all(|x| (x - t).abs() > 1.0) { pk.push(t); } if pk.len() == 3 { break; } }
    pk.sort_by(|a, b| a.partial_cmp(b).unwrap());
    Some(Look { frames: n, brightness: r3(mean), contrast: r3(contrast), saturation: r3(sum_s / px), warmth: r3(sum_w / px), palette: swatches, motion: r3(motion), motion_high_share: r3(high), motion_peaks: pk, jumps })
}

/// Décode une vidéo en images 64×36 (4/s, 240 s au plus) et mesure son look.
pub fn look_file(path: &std::path::Path) -> Option<Look> {
    let mut ch = crate::studio::cmd("ffmpeg").args(["-v", "error", "-i"]).arg(path)
        .args(["-an", "-map", "0:v:0", "-t", "240", "-vf", &format!("fps={FPS},scale={W}:{H}:flags=area,format=rgb24"), "-f", "rawvideo", "-"]).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let mut raw = Vec::new(); ch.stdout.take()?.read_to_end(&mut raw).ok()?;
    let _ = ch.wait();
    look_of(&raw)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn frames(colors: &[(u8, u8, u8)]) -> Vec<u8> { colors.iter().flat_map(|c| (0..W * H).flat_map(move |_| [c.0, c.1, c.2])).collect() }
    #[test]
    fn rouge_fixe() {
        let l = look_of(&frames(&[(220, 30, 30); 8])).unwrap();
        assert!(l.warmth > 0.6 && l.saturation > 0.8 && l.contrast < 0.01 && l.motion == 0.0 && l.jumps == 0, "{l:?}");
        assert_eq!(l.palette.len(), 1); assert!(l.palette[0].share > 0.99); assert!(l.palette[0].hex.starts_with("#d")); assert!(l.motion_peaks.is_empty());
    }
    #[test]
    fn coupes_hors_mouvement_et_froid() {
        // bleu, bleu, puis blanc : un saut brusque (coupe), pas du mouvement
        let l = look_of(&frames(&[(20, 20, 200), (20, 20, 200), (255, 255, 255), (255, 255, 255)])).unwrap();
        assert_eq!(l.jumps, 1); assert!(l.motion < 0.01, "{l:?}"); assert!(l.contrast > 0.2);
        assert!(l.palette.len() == 2, "{:?}", l.palette);
        let froid = look_of(&frames(&[(20, 40, 200); 4])).unwrap(); assert!(froid.warmth < -0.5);
    }
    #[test]
    fn mouvement_progressif() {
        // un gris qui s'éclaircit de 9/255 par instant : mouvement net (0,035) sans coupe
        let l = look_of(&frames(&(0..10).map(|i| { let v = (60 + i * 9) as u8; (v, v, v) }).collect::<Vec<_>>())).unwrap();
        assert_eq!(l.jumps, 0); assert!(l.motion > 0.03 && l.motion < 0.04, "{l:?}"); assert_eq!(l.motion_high_share, 0.0);
        assert!(look_of(&frames(&[(1, 1, 1)])).is_none());
    }
}
