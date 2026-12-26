//! Dérush : ce que ffmpeg mesure sur un rush, sans rien écrire.
//! Les silences (son sous un seuil assez longtemps) et, pour une capture d'écran, les passages où l'image ne bouge pas.
//! Rien ne tourne hors de la machine. Les décisions de coupe sont prises côté interface (`derush.ts`), par un plan que l'humain peut défaire.

use serde::Serialize;
use std::process::Stdio;

#[derive(Serialize, Debug, PartialEq)]
pub struct Scan {
    pub duration: f64,
    pub audio: bool,
    pub video: bool,
    /// Passages (début, fin) en secondes de la source.
    pub silences: Vec<(f64, f64)>,
    pub freezes: Vec<(f64, f64)>,
}

fn r2(x: f64) -> f64 { (x * 100.0).round() / 100.0 }

/// Le nombre qui suit `key` dans une ligne du journal de ffmpeg (« silence_start: 1.23 »).
fn after(line: &str, key: &str) -> Option<f64> {
    let i = line.find(key)?;
    line[i + key.len()..].trim_start_matches(':').split_whitespace().next()?.parse().ok()
}

/// Lit les couples début/fin d'un journal. Un début sans fin va jusqu'à la fin du fichier.
pub fn parse_spans(log: &str, start_key: &str, end_key: &str, duration: f64) -> Vec<(f64, f64)> {
    let mut out = Vec::new();
    let mut open: Option<f64> = None;
    for line in log.lines() {
        if let Some(a) = after(line, start_key) { open = Some(a.max(0.0)); }
        else if let Some(b) = after(line, end_key) {
            if let Some(a) = open.take() { if b > a { out.push((r2(a), r2(b.min(duration.max(b))))); } }
        }
    }
    if let Some(a) = open { if duration > a { out.push((r2(a), r2(duration))); } }
    out
}

fn run(args: &[&str], f: &std::path::Path) -> Result<String, String> {
    let o = crate::studio::cmd("ffmpeg").args(["-hide_banner", "-nostats", "-loglevel", "info", "-i"]).arg(f).args(args).args(["-f", "null", "-"])
        .stdout(Stdio::null()).stderr(Stdio::piped()).output().map_err(|e| format!("ffmpeg introuvable : {e}"))?;
    if !o.status.success() { return Err(format!("ffmpeg a échoué : {}", String::from_utf8_lossy(&o.stderr).lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").trim())); }
    Ok(String::from_utf8_lossy(&o.stderr).to_string())
}

pub fn scan(root: &str, rel: &str, noise_db: f64, min_silence: f64, freeze: bool) -> Result<Scan, String> {
    let f = crate::studio::safe_join(root, rel)?;
    let probe = crate::studio::studio_probe(root.to_string(), rel.to_string())?;
    if probe.duration <= 0.0 { return Err("Durée illisible : ce fichier n'est pas un média lisible.".into()); }
    let noise = noise_db.clamp(-70.0, -15.0);
    let min = min_silence.clamp(0.1, 5.0);
    let silences = if probe.audio {
        let log = run(&["-map", "0:a:0", "-af", &format!("silencedetect=noise={noise}dB:d={min}")], &f)?;
        parse_spans(&log, "silence_start", "silence_end", probe.duration)
    } else { Vec::new() };
    let freezes = if freeze && probe.video {
        let log = run(&["-map", "0:v:0", "-vf", "freezedetect=n=0.003:d=1.5"], &f)?;
        parse_spans(&log, "freeze_start", "freeze_end", probe.duration)
    } else { Vec::new() };
    Ok(Scan { duration: r2(probe.duration), audio: probe.audio, video: probe.video, silences, freezes })
}

#[tauri::command(async)]
pub fn studio_derush_scan(root: String, rel: String, noise_db: Option<f64>, min_silence: Option<f64>, freeze: Option<bool>) -> Result<Scan, String> {
    scan(&root, &rel, noise_db.unwrap_or(-35.0), min_silence.unwrap_or(0.4), freeze.unwrap_or(false))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lit_les_silences_et_les_gels_du_journal() {
        let log = "[silencedetect @ 0x1] silence_start: 1.5\n[silencedetect @ 0x1] silence_end: 3.25 | silence_duration: 1.75\n[silencedetect @ 0x1] silence_start: 9.1\n";
        assert_eq!(parse_spans(log, "silence_start", "silence_end", 10.0), vec![(1.5, 3.25), (9.1, 10.0)]);
        let fz = "[freezedetect @ 0x2] lavfi.freezedetect.freeze_start: 2\n[freezedetect @ 0x2] lavfi.freezedetect.freeze_duration: 3\n[freezedetect @ 0x2] lavfi.freezedetect.freeze_end: 5\n";
        assert_eq!(parse_spans(fz, "freeze_start", "freeze_end", 10.0), vec![(2.0, 5.0)]);
        assert!(parse_spans("rien d'utile", "silence_start", "silence_end", 10.0).is_empty());
    }

    #[test]
    fn mesure_un_son_de_synthese() {
        if crate::studio::studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("vh-derush-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        // 0-2 s : son ; 2-4,5 s : silence ; 4,5-7 s : son.
        let ok = crate::studio::cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "aevalsrc=0.5*sin(2*PI*300*t)*(lt(t\\,2)+gt(t\\,4.5)):s=16000:d=7", "rush.wav"]).current_dir(&dir).status().unwrap().success();
        assert!(ok);
        let s = scan(dir.to_str().unwrap(), "rush.wav", -35.0, 0.4, false).unwrap();
        assert!((s.duration - 7.0).abs() < 0.1, "{s:?}");
        assert_eq!(s.silences.len(), 1, "{s:?}");
        assert!((s.silences[0].0 - 2.0).abs() < 0.1 && (s.silences[0].1 - 4.5).abs() < 0.1, "{s:?}");
        assert!(s.freezes.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
