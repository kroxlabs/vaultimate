//! Tempo et temps forts d'une musique (ou de la bande son d'une vidéo), sans programme externe autre que ffmpeg :
//! ffmpeg décode en mono 11 025 Hz, l'analyse (énergie, onsets, autocorrélation) est faite ici.
use serde::Serialize;
use std::io::Read;
use std::process::Stdio;

const SR: usize = 11_025;
const WIN: usize = 512;
const HOP: usize = 128; // ≈ 11,6 ms

#[derive(Serialize, Debug, PartialEq)]
pub struct Tempo {
    pub bpm: f64,
    /// 0 à 1 : netteté de la pulsation (en dessous de 0,25 le rythme est flou ou absent)
    pub confidence: f64,
    pub first_beat: f64,
    pub beats: Vec<f64>,
    pub duration: f64,
}

/// Force de l'attaque à chaque pas : hausse de l'énergie (échelle logarithmique) d'un signal filtré passe-haut.
fn onset_curve(x: &[f32]) -> Vec<f64> {
    let hp: Vec<f32> = std::iter::once(0.0).chain(x.windows(2).map(|w| w[1] - w[0])).collect();
    let n = if hp.len() >= WIN { (hp.len() - WIN) / HOP + 1 } else { 0 };
    let mut env = Vec::with_capacity(n);
    for i in 0..n { let s = &hp[i * HOP..i * HOP + WIN]; env.push(((s.iter().map(|v| (*v as f64) * (*v as f64)).sum::<f64>() / WIN as f64) + 1e-9).ln()); }
    let mut o: Vec<f64> = env.windows(2).map(|w| (w[1] - w[0]).max(0.0)).collect();
    o.insert(0, 0.0);
    // moyenne glissante retirée : seules les attaques qui dépassent le niveau local comptent
    let k = 40usize;
    let mut out = vec![0.0; o.len()];
    for i in 0..o.len() { let a = i.saturating_sub(k); let b = (i + k).min(o.len() - 1); let m = o[a..=b].iter().sum::<f64>() / (b - a + 1) as f64; out[i] = (o[i] - m).max(0.0); }
    out
}

/// Tempo (60 à 180 battements/min) par autocorrélation de la courbe d'attaques, puis phase par le meilleur alignement d'une grille régulière.
pub fn tempo_of(x: &[f32]) -> Option<Tempo> {
    let o = onset_curve(x);
    let step = HOP as f64 / SR as f64;
    let duration = x.len() as f64 / SR as f64;
    if o.len() < (6.0 / step) as usize || o.iter().cloned().fold(0.0, f64::max) < 0.5 { return None; }
    let lag = |bpm: f64| 60.0 / bpm / step;
    let (lo, hi) = (lag(180.0).floor() as usize, lag(60.0).ceil() as usize);
    let ac = |l: usize| -> f64 { (0..o.len() - l).map(|i| o[i] * o[i + l]).sum::<f64>() / (o.len() - l) as f64 };
    let mut best = (0usize, f64::MIN); let mut all = Vec::new();
    for l in lo..=hi {
        let bpm = 60.0 / (l as f64 * step);
        // préférence douce pour les tempos usuels (autour de 120) : évite de choisir la moitié ou le double
        let prior = (-(bpm / 120.0).ln().powi(2) / (2.0 * 0.45f64.powi(2))).exp();
        let v = ac(l) * (0.6 + 0.4 * prior); all.push(v);
        if v > best.1 { best = (l, v); }
    }
    let mean = all.iter().sum::<f64>() / all.len() as f64;
    if best.1 <= 0.0 || mean <= 0.0 { return None; }
    // affinage sub-pas : parabole autour du pic
    let (l, a0) = (best.0, ac(best.0)); let (am, ap) = (ac(l - 1), ac(l + 1));
    let d = am - 2.0 * a0 + ap; let frac = if d.abs() > 1e-12 { 0.5 * (am - ap) / d } else { 0.0 };
    let period = (l as f64 + frac.clamp(-1.0, 1.0)) * step;
    let bpm = 60.0 / period;
    let confidence = (1.0 - mean / best.1).clamp(0.0, 1.0);
    // phase : décalage de la grille qui capte le plus d'attaques
    let nph = (period / step).round() as usize;
    let mut bp = (0usize, f64::MIN);
    for ph in 0..nph {
        let mut s = 0.0; let mut t = ph as f64; while (t as usize) < o.len() { let i = t.round() as usize; if i < o.len() { s += o[i]; } t += period / step; }
        if s > bp.1 { bp = (ph, s); }
    }
    // la courbe d'attaques monte quand le coup entre dans la fenêtre : on recale d'une demi-fenêtre
    let first = bp.0 as f64 * step + WIN as f64 / 2.0 / SR as f64;
    let mut beats = Vec::new(); let mut t = first; while t < duration - 0.05 { beats.push((t * 1000.0).round() / 1000.0); t += period; }
    Some(Tempo { bpm: (bpm * 10.0).round() / 10.0, confidence: (confidence * 100.0).round() / 100.0, first_beat: (first * 1000.0).round() / 1000.0, beats, duration: (duration * 100.0).round() / 100.0 })
}

/// Décode la bande son (240 s au plus) en mono 11 025 Hz.
fn decode(f: &std::path::Path) -> Result<Vec<f32>, String> {
    let mut ch = crate::studio::cmd("ffmpeg").args(["-v", "error", "-i"]).arg(f).args(["-vn", "-map", "0:a:0", "-ac", "1", "-ar", &SR.to_string(), "-t", "240", "-f", "f32le", "-"]).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|_| "ffmpeg introuvable : installe ffmpeg et relance Vaultimate".to_string())?;
    let mut raw = Vec::new(); ch.stdout.take().unwrap().read_to_end(&mut raw).map_err(|e| e.to_string())?;
    let st = ch.wait().map_err(|e| e.to_string())?;
    if !st.success() || raw.len() < 4 { return Err("Ce fichier n'a pas de son lisible.".into()); }
    Ok(raw.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
}
/// Tempo d'un fichier, ou rien s'il n'a pas de pulsation claire.
pub fn tempo_file(f: &std::path::Path) -> Option<Tempo> { tempo_of(&decode(f).ok()?) }

#[tauri::command(async)]
pub fn studio_tempo(root: String, rel: String) -> Result<Tempo, String> {
    let f = crate::studio::safe_join(&root, &rel)?;
    tempo_of(&decode(&f)?).ok_or_else(|| "Pas de pulsation claire dans ce son (parole seule, ambiance, trop court : 6 s au moins).".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Pistes de clics de synthèse : battements nets à un tempo connu, première attaque à `first` secondes.
    fn clicks(bpm: f64, first: f64, secs: f64) -> Vec<f32> {
        let n = (secs * SR as f64) as usize; let p = 60.0 / bpm; let mut x = vec![0.0f32; n];
        let mut t = first; while t < secs { let s = (t * SR as f64) as usize; for k in 0..150 { if s + k < n { x[s + k] = (0.8 * (-(k as f32) / 40.0).exp() * (k as f32 * 0.9).sin()) as f32; } } t += p; }
        x
    }
    #[test]
    fn tempos_de_synthese() {
        for (bpm, first) in [(120.0, 0.3), (90.0, 0.17), (140.0, 0.05), (75.0, 0.4)] {
            let t = tempo_of(&clicks(bpm, first, 20.0)).expect("pulsation");
            assert!((t.bpm - bpm).abs() < 1.5, "{bpm} → {}", t.bpm);
            assert!(t.confidence > 0.3, "confiance {}", t.confidence);
            assert!((t.first_beat - first).abs() < 0.04, "première attaque {first} → {}", t.first_beat);
            assert!(t.beats.len() as f64 >= 20.0 / (60.0 / bpm) - 2.0);
        }
    }
    #[test]
    fn silence_et_bruit_sans_pulsation() {
        assert!(tempo_of(&vec![0.0; SR * 12]).is_none());
        assert!(tempo_of(&clicks(120.0, 0.0, 3.0)).is_none(), "trop court");
        let mut s = 12345u32; let noise: Vec<f32> = (0..SR * 15).map(|_| { s = s.wrapping_mul(1664525).wrapping_add(1013904223); (s >> 16) as f32 / 32768.0 - 1.0 }).collect();
        if let Some(t) = tempo_of(&noise) { assert!(t.confidence < 0.5, "bruit pris pour un rythme : {}", t.confidence); }
    }

    #[test]
    fn fichier_reel_via_ffmpeg() {
        let dir = std::env::temp_dir().join(format!("tempo{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        // clics de 1 kHz toutes les 0,5 s (120 BPM), le premier à 0,3 s
        let ok = crate::studio::cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "aevalsrc=sin(2*PI*1000*t)*lt(mod(t+0.2\\,0.5)\\,0.03):s=44100:d=12", "m.wav"]).current_dir(&dir).status().unwrap().success();
        assert!(ok);
        let t = studio_tempo(dir.to_string_lossy().to_string(), "m.wav".into()).unwrap();
        assert!((t.bpm - 120.0).abs() < 1.5, "bpm {}", t.bpm);
        assert!((t.first_beat - 0.3).abs() < 0.05, "premier temps {}", t.first_beat);
        assert!(studio_tempo(dir.to_string_lossy().to_string(), "absent.wav".into()).is_err());
    }
}
