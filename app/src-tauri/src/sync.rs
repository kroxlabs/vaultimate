//! Synchronisation de deux prises de la même scène (multi-caméra, ou caméra et micro séparé) par le son.
//! On compare l'enveloppe du volume des deux fichiers (200 valeurs par seconde) et on cherche le décalage où elles se ressemblent le plus.
//! Précision d'environ 5 ms ; la confiance dit si le résultat est fiable (un son en commun, assez de relief). Local, sans GPU.

use serde::Serialize;
use std::io::Read;
use std::process::Stdio;

const SR: usize = 8000;
const STEP: usize = 40; // 8000 / 40 = 200 valeurs par seconde
const ENV_HZ: f64 = 200.0;

#[derive(Serialize, Debug, PartialEq)]
pub struct Sync {
    /// Le même son est à l'instant t de A et t - offset de B : pour caler B sur A, B commence `offset` secondes après le début de A (négatif : B commence avant).
    pub offset: f64,
    /// 0 à 1 : ressemblance des deux enveloppes au meilleur décalage. Sous 0,4, ne pas s'y fier.
    pub confidence: f64,
    /// Rapport entre le meilleur pic et le meilleur autre pic éloigné d'au moins 0,5 s : près de 1, deux décalages se valent (son répétitif).
    pub ratio: f64,
    pub seconds: f64,
}

fn r3(x: f64) -> f64 { (x * 1000.0).round() / 1000.0 }

/// Enveloppe : moyenne de |x| par paquets de STEP échantillons, puis centrée.
pub fn envelope(x: &[f32]) -> Vec<f64> {
    let mut e: Vec<f64> = x.chunks(STEP).map(|c| c.iter().map(|v| v.abs() as f64).sum::<f64>() / c.len() as f64).collect();
    let m = e.iter().sum::<f64>() / e.len().max(1) as f64;
    for v in e.iter_mut() { *v -= m; }
    e
}

/// Décalage `lag` (en valeurs d'enveloppe) maximisant Σ a[i + lag] · b[i], normalisé sur la zone commune.
pub fn best_lag(a: &[f64], b: &[f64], max_lag: i64) -> (i64, f64, f64) {
    let corr = |lag: i64| -> f64 {
        let (mut s, mut na, mut nb) = (0.0, 0.0, 0.0);
        let lo = (-lag).max(0) as usize;
        let hi = (a.len() as i64 - lag).min(b.len() as i64).max(0) as usize;
        if hi <= lo + 50 { return 0.0; }
        for i in lo..hi { let (x, y) = (a[(i as i64 + lag) as usize], b[i]); s += x * y; na += x * x; nb += y * y; }
        if na <= 0.0 || nb <= 0.0 { 0.0 } else { s / (na * nb).sqrt() }
    };
    let scores: Vec<(i64, f64)> = (-max_lag..=max_lag).map(|l| (l, corr(l))).collect();
    let (bl, bs) = scores.iter().copied().fold((0, f64::MIN), |m, x| if x.1 > m.1 { x } else { m });
    let guard = (0.5 * ENV_HZ) as i64;
    let second = scores.iter().filter(|(l, _)| (l - bl).abs() > guard).map(|x| x.1).fold(f64::MIN, f64::max);
    let ratio = if second > 1e-9 { bs / second } else { 99.0 };
    (bl, bs.max(0.0), ratio)
}

fn samples(f: &std::path::Path, secs: f64) -> Result<Vec<f32>, String> {
    let mut ch = crate::studio::cmd("ffmpeg").args(["-v", "error", "-t", &format!("{secs}"), "-i"]).arg(f).args(["-vn", "-map", "0:a:0", "-ac", "1", "-ar", &SR.to_string(), "-f", "f32le", "-"])
        .stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|_| "ffmpeg introuvable : installe ffmpeg et relance Vaultimate".to_string())?;
    let mut raw = Vec::new(); ch.stdout.take().unwrap().read_to_end(&mut raw).map_err(|e| e.to_string())?;
    if !ch.wait().map_err(|e| e.to_string())?.success() || raw.len() < SR * 4 * 2 { return Err("Ce fichier n'a pas de son lisible (2 s au moins).".into()); }
    Ok(raw.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect())
}

pub fn sync(root: &str, a: &str, b: &str, max_offset: f64, seconds: f64) -> Result<Sync, String> {
    let (fa, fb) = (crate::studio::safe_join(root, a)?, crate::studio::safe_join(root, b)?);
    let secs = seconds.clamp(10.0, 180.0);
    let ea = envelope(&samples(&fa, secs)?);
    let eb = envelope(&samples(&fb, secs)?);
    let max = (max_offset.clamp(1.0, 60.0) * ENV_HZ) as i64;
    let (lag, conf, ratio) = best_lag(&ea, &eb, max);
    Ok(Sync { offset: r3(lag as f64 / ENV_HZ), confidence: r3(conf), ratio: r3(ratio), seconds: secs })
}

#[tauri::command(async)]
pub fn studio_sync(root: String, a: String, b: String, max_offset: Option<f64>, seconds: Option<f64>) -> Result<Sync, String> {
    sync(&root, &a, &b, max_offset.unwrap_or(20.0), seconds.unwrap_or(90.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Un son pseudo-aléatoire fait de rafales d'inégale durée : sans répétition, donc un seul décalage possible.
    fn rafales(secs: f64, shift: f64) -> Vec<f32> {
        let n = (secs * SR as f64) as usize; let mut out = vec![0f32; n]; let mut s: u64 = 12345; let mut t = 0usize;
        let mut next = || { s = s.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); (s >> 33) as usize };
        let mut spans = vec![];
        while t < n + (shift * SR as f64) as usize { let gap = 2000 + next() % 9000; let len = 800 + next() % 5000; spans.push((t + gap, t + gap + len, 0.3 + (next() % 70) as f32 / 100.0)); t += gap + len; }
        let off = (shift * SR as f64) as usize;
        for (a, b, amp) in spans { for i in a..b { if i >= off && i - off < n { out[i - off] = amp * if i % 2 == 0 { 1.0 } else { -1.0 }; } } }
        out
    }

    #[test]
    fn retrouve_le_decalage_de_deux_enveloppes() {
        let a = envelope(&rafales(40.0, 0.0));
        let b = envelope(&rafales(40.0, 1.3)); // b = a avancé de 1,3 s : le son de a à t est dans b à t - 1,3
        let (lag, conf, ratio) = best_lag(&a, &b, (5.0 * ENV_HZ) as i64);
        assert!((lag as f64 / ENV_HZ - 1.3).abs() < 0.02, "décalage {lag}");
        assert!(conf > 0.8, "confiance {conf}");
        assert!(ratio > 1.3, "rapport {ratio}");
        let (_, c2, _) = best_lag(&a, &envelope(&vec![0f32; 40 * SR]), (5.0 * ENV_HZ) as i64);
        assert!(c2 < 0.01, "silence : aucune confiance, {c2}");
    }

    #[test]
    fn synchronise_deux_fichiers_reels() {
        if crate::studio::studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("sync{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        for (name, shift) in [("a", 0.0), ("b", 2.5)] {
            let raw: Vec<u8> = rafales(30.0, shift).iter().flat_map(|v| v.to_le_bytes()).collect();
            std::fs::write(dir.join(format!("{name}.raw")), raw).unwrap();
            assert!(crate::studio::cmd("ffmpeg").args(["-v", "error", "-y", "-f", "f32le", "-ar", "8000", "-ac", "1", "-i", &format!("{name}.raw"), &format!("{name}.wav")]).current_dir(&dir).status().unwrap().success());
        }
        let r = sync(dir.to_str().unwrap(), "a.wav", "b.wav", 10.0, 30.0).unwrap();
        assert!((r.offset - 2.5).abs() < 0.03, "{r:?}");
        assert!(r.confidence > 0.7, "{r:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
