//! Rythme d'une musique (ou de la bande son d'une vidéo) du dossier : ffmpeg décode, `rhythm` mesure.
pub use crate::rhythm::Rhythm as Tempo;
use crate::rhythm::{rhythm_of, SR};
use std::io::Read;
use std::process::Stdio;

/// Décode la bande son (240 s au plus) en mono 22 050 Hz.
fn decode(f: &std::path::Path) -> Result<Vec<f32>, String> {
    let mut ch = crate::studio::cmd("ffmpeg").args(["-v", "error", "-i"]).arg(f).args(["-vn", "-map", "0:a:0", "-ac", "1", "-ar", &SR.to_string(), "-t", "240", "-f", "f32le", "-"]).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|_| "ffmpeg introuvable : installe ffmpeg et relance Vaultimate".to_string())?;
    let mut raw = Vec::new(); ch.stdout.take().unwrap().read_to_end(&mut raw).map_err(|e| e.to_string())?;
    let st = ch.wait().map_err(|e| e.to_string())?;
    if !st.success() || raw.len() < 4 { return Err("Ce fichier n'a pas de son lisible.".into()); }
    Ok(raw.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
}
/// Tempo d'un fichier, ou rien s'il n'a pas de pulsation claire.
pub fn tempo_file(f: &std::path::Path) -> Option<Tempo> { rhythm_of(&decode(f).ok()?) }

#[tauri::command(async)]
pub fn studio_tempo(root: String, rel: String) -> Result<Tempo, String> {
    let f = crate::studio::safe_join(&root, &rel)?;
    rhythm_of(&decode(&f)?).ok_or_else(|| "Pas de pulsation claire dans ce son (parole seule, ambiance, trop court : 6 s au moins).".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Pistes de clics de synthèse : battements nets à un tempo connu, première attaque à `first` secondes.
    fn clicks(bpm: f64, first: f64, secs: f64) -> Vec<f32> {
        let n = (secs * SR as f64) as usize; let p = 60.0 / bpm; let mut x = vec![0.0f32; n];
        let mut t = first; while t < secs { let s = (t * SR as f64) as usize; for k in 0..300 { if s + k < n { x[s + k] = (0.8 * (-(k as f32) / 80.0).exp() * (k as f32 * 0.45).sin()) as f32; } } t += p; }
        x
    }
    #[test]
    fn tempos_de_synthese() {
        for (bpm, first) in [(120.0, 0.3), (90.0, 0.17), (140.0, 0.05), (75.0, 0.4)] {
            let t = rhythm_of(&clicks(bpm, first, 20.0)).expect("pulsation");
            assert!((t.bpm - bpm).abs() < 0.3, "{bpm} → {}", t.bpm);
            assert!(t.confidence > 0.3, "confiance {}", t.confidence);
            assert!((t.first_beat - first).abs() < 0.015, "première attaque {first} → {}", t.first_beat);
            assert!(t.beats.len() as f64 >= 20.0 / (60.0 / bpm) - 2.0);
        }
    }
    #[test]
    fn silence_et_bruit_sans_pulsation() {
        assert!(rhythm_of(&vec![0.0; SR * 12]).is_none());
        assert!(rhythm_of(&clicks(120.0, 0.0, 3.0)).is_none(), "trop court");
        let mut s = 12345u32; let noise: Vec<f32> = (0..SR * 15).map(|_| { s = s.wrapping_mul(1664525).wrapping_add(1013904223); (s >> 16) as f32 / 32768.0 - 1.0 }).collect();
        if let Some(t) = rhythm_of(&noise) { assert!(t.confidence < 0.5, "bruit pris pour un rythme : {}", t.confidence); }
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
