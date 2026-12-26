//! Écouter un fichier son ou vidéo du dossier : où il y a de la parole, de la musique (ou un son continu) et du silence,
//! un spectrogramme en image, et un extrait en WAV 16 kHz mono que l'IA peut envoyer à sa propre transcription.
//! Tout est mesuré ici avec ffmpeg ; la distinction parole / musique est une estimation (rythme de l'enveloppe), pas une certitude.
use serde::Serialize;
use std::io::Read;
use std::process::Stdio;

const SR: usize = 16_000;
const FRAME: usize = SR / 50; // 20 ms
const WIN_FRAMES: usize = 100; // fenêtres de 2 s

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Part { pub from: f64, pub to: f64, pub kind: String }
#[derive(Serialize, Debug)]
pub struct Heard {
    pub from: f64, pub to: f64, pub parts: Vec<Part>,
    pub speech_share: f64, pub music_share: f64, pub silence_share: f64,
    pub spectrogram: String, pub excerpt: Option<String>,
}

/// Parole, son continu (musique, ambiance) ou silence, pour chaque fenêtre de 2 s.
/// La parole a une enveloppe qui bat entre 3 et 7 Hz (syllabes, pauses) avec de forts contrastes ; la musique est plus régulière.
fn classify(env: &[f64]) -> &'static str {
    let mean = env.iter().sum::<f64>() / env.len() as f64;
    let peak_db = 20.0 * env.iter().cloned().fold(0.0, f64::max).max(1e-9).log10();
    if peak_db < -50.0 || mean < 1e-5 { return "silence"; }
    let var = env.iter().map(|e| (e - mean).powi(2)).sum::<f64>() / env.len() as f64;
    let cv = var.sqrt() / mean;
    if var < 1e-14 { return "music"; }
    // part de la variance de l'enveloppe entre 3 et 7 Hz (Goertzel, pas de 0,5 Hz ; 50 images par seconde)
    let n = env.len() as f64; let mut band = 0.0;
    let mut f = 3.0; while f <= 7.0 { let w = 2.0 * std::f64::consts::PI * f / 50.0; let (mut c, mut s) = (0.0, 0.0);
        for (i, e) in env.iter().enumerate() { c += (e - mean) * (w * i as f64).cos(); s += (e - mean) * (w * i as f64).sin(); }
        band += (c * c + s * s) / n; f += 0.5; }
    let share = 2.0 * band / (n * var); // part (unilatérale) de la variance dans la bande
    if cv >= 0.5 && share >= 0.12 { "speech" } else { "music" }
}

pub fn parts_of(x: &[f32], offset: f64) -> Vec<Part> {
    let env: Vec<f64> = x.chunks_exact(FRAME).map(|c| (c.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / FRAME as f64).sqrt()).collect();
    let mut kinds: Vec<&str> = env.chunks(WIN_FRAMES).map(|w| if w.len() < WIN_FRAMES / 2 { "" } else { classify(w) }).collect();
    // une fenêtre isolée entre deux fenêtres identiques prend leur nom (évite le clignotement)
    for i in 1..kinds.len().saturating_sub(1) { if kinds[i - 1] == kinds[i + 1] && kinds[i] != kinds[i - 1] && !kinds[i - 1].is_empty() { kinds[i] = kinds[i - 1]; } }
    let total = x.len() as f64 / SR as f64; let mut out: Vec<Part> = Vec::new();
    for (i, k) in kinds.iter().enumerate() {
        let k: String = if k.is_empty() { match out.last() { Some(p) => p.kind.clone(), None => continue } } else { k.to_string() };
        let (a, b) = (i as f64 * 2.0, ((i as f64 + 1.0) * 2.0).min(total));
        match out.last_mut() { Some(p) if p.kind == k => p.to = b + offset, _ => out.push(Part { from: a + offset, to: b + offset, kind: k.clone() }) }
    }
    for p in out.iter_mut() { p.from = (p.from * 100.0).round() / 100.0; p.to = (p.to * 100.0).round() / 100.0; }
    out
}

fn num(x: f64) -> String { format!("{x:.3}") }

pub fn hear(root: &str, rel: &str, from: Option<f64>, to: Option<f64>, excerpt: bool) -> Result<Heard, String> {
    let f = crate::studio::safe_join(root, rel)?;
    let probe = crate::studio::studio_probe(root.to_string(), rel.to_string())?;
    if !probe.audio { return Err("Ce fichier n'a pas de son.".into()); }
    let a = from.filter(|x| x.is_finite()).unwrap_or(0.0).clamp(0.0, probe.duration);
    let b = to.filter(|x| x.is_finite()).unwrap_or(probe.duration).min(probe.duration).min(a + 240.0);
    if b - a < 1.0 { return Err("Il faut au moins 1 seconde à écouter (from < to).".into()); }
    let mut ch = crate::studio::cmd("ffmpeg").args(["-v", "error", "-ss", &num(a), "-t", &num(b - a), "-i"]).arg(&f).args(["-vn", "-map", "0:a:0", "-ac", "1", "-ar", &SR.to_string(), "-f", "f32le", "-"]).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|_| "ffmpeg introuvable : installe ffmpeg et relance Vaultimate".to_string())?;
    let mut raw = Vec::new(); ch.stdout.take().unwrap().read_to_end(&mut raw).map_err(|e| e.to_string())?;
    if !ch.wait().map_err(|e| e.to_string())?.success() || raw.len() < SR * 4 { return Err("Ce fichier n'a pas de son lisible.".into()); }
    let x: Vec<f32> = raw.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
    let parts = parts_of(&x, a);
    let span = (b - a).max(1e-6);
    let share = |k: &str| (parts.iter().filter(|p| p.kind == k).map(|p| p.to - p.from).sum::<f64>() / span * 100.0).round() / 100.0;
    let dir = std::path::Path::new(root).join("rendus"); std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stem: String = std::path::Path::new(rel).file_stem().map(|s| s.to_string_lossy().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(30).collect()).unwrap_or_default();
    let stem = if stem.is_empty() { "son".to_string() } else { stem };
    let free = |name: String, ext: &str| { let mut p = dir.join(format!("{name}.{ext}")); let mut n = 2; while p.exists() { p = dir.join(format!("{name}-{n}.{ext}")); n += 1; } p };
    let rel_of = |p: &std::path::Path| format!("rendus/{}", p.file_name().unwrap().to_string_lossy());
    let png = free(format!("spectre-{stem}"), "png");
    let o = crate::studio::cmd("ffmpeg").args(["-v", "error", "-y", "-ss", &num(a), "-t", &num(b - a), "-i"]).arg(&f).args(["-filter_complex", "[0:a:0]aresample=22050,showspectrumpic=s=1024x384:legend=0:scale=log[o]", "-map", "[o]", "-frames:v", "1"]).arg(&png).output().map_err(|e| e.to_string())?;
    if !o.status.success() { return Err(format!("Spectrogramme impossible : {}", String::from_utf8_lossy(&o.stderr).trim())); }
    let excerpt = if excerpt {
        let w = free(format!("extrait-{stem}"), "wav");
        let o = crate::studio::cmd("ffmpeg").args(["-v", "error", "-y", "-ss", &num(a), "-t", &num(b - a), "-i"]).arg(&f).args(["-vn", "-map", "0:a:0", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le"]).arg(&w).output().map_err(|e| e.to_string())?;
        if !o.status.success() { return Err(format!("Extrait impossible : {}", String::from_utf8_lossy(&o.stderr).trim())); }
        Some(rel_of(&w))
    } else { None };
    Ok(Heard { from: (a * 100.0).round() / 100.0, to: (b * 100.0).round() / 100.0, speech_share: share("speech"), music_share: share("music"), silence_share: share("silence"), parts, spectrogram: rel_of(&png), excerpt })
}

#[tauri::command(async)]
pub fn studio_hear(root: String, rel: String, from: Option<f64>, to: Option<f64>, excerpt: Option<bool>) -> Result<Heard, String> { hear(&root, &rel, from, to, excerpt.unwrap_or(false)) }

#[cfg(test)]
mod tests {
    use super::*;
    fn gen(expr: &str, d: u32, dir: &std::path::Path, name: &str) {
        assert!(crate::studio::cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", &format!("aevalsrc={expr}:s=16000:d={d}"), name]).current_dir(dir).status().unwrap().success());
    }
    #[test]
    fn parole_musique_silence_de_synthese() {
        if crate::studio::studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("vh-hear-{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        // 0-8 s : bruit haché à 4 Hz avec des variations de niveau (comme des syllabes) ; 8-16 s : accord continu ; 16-24 s : silence
        gen("if(lt(t\\,8)\\,(random(0)*2-1)*0.5*lt(mod(t\\,0.25)\\,0.14)*(0.5+0.5*sin(2*PI*0.7*t))\\,if(lt(t\\,16)\\,0.3*sin(2*PI*220*t)+0.2*sin(2*PI*330*t)\\,0))", 24, &dir, "m.wav");
        let h = hear(&dir.to_string_lossy(), "m.wav", None, None, true).unwrap();
        let kind_at = |t: f64| h.parts.iter().find(|p| p.from <= t && t < p.to).map(|p| p.kind.clone()).unwrap_or_default();
        assert_eq!(kind_at(3.0), "speech", "{:?}", h.parts); assert_eq!(kind_at(12.0), "music", "{:?}", h.parts); assert_eq!(kind_at(20.0), "silence", "{:?}", h.parts);
        assert!((h.speech_share - 0.33).abs() < 0.1 && (h.silence_share - 0.33).abs() < 0.1, "{h:?}");
        assert!(dir.join(&h.spectrogram).exists() && dir.join(h.excerpt.clone().unwrap()).exists());
        let cut = hear(&dir.to_string_lossy(), "m.wav", Some(9.0), Some(15.0), false).unwrap(); assert!(cut.excerpt.is_none() && cut.music_share > 0.9 && cut.from == 9.0, "{cut:?}");
        assert!(hear(&dir.to_string_lossy(), "m.wav", Some(5.0), Some(5.5), false).is_err());
        assert!(hear(&dir.to_string_lossy(), "../x.wav", None, None, false).is_err());
        std::fs::remove_dir_all(dir).ok();
    }
}
