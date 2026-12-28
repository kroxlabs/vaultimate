//! Clips de personnages : l'enveloppe sonore d'une voix (pour que la bouche suive la parole) et l'assemblage des images dessinées par l'interface en un clip vidéo avec la voix.
//! Les images arrivent par la séquence habituelle (`studio_seq_put_bytes`, dossier `rendus/.seq-…`) ; le clip fini va dans `rush/personnages/`.
use crate::studio::{cmd, safe_join, seq_dir_ok, video_encoder};
use crate::studiofs::{free, init};
use std::io::Read;
use std::path::Path;
use std::process::Stdio;

const SAMPLE_RATE: usize = 16_000;
const MIN_FPS: f64 = 5.0;
const MAX_FPS: f64 = 30.0;
const OUT_WIDTH: u32 = 1080;
const OUT_HEIGHT: u32 = 1920;
const OUT_FPS: u32 = 30;
/// Niveau (de l'enveloppe normalisée) sous lequel on considère la bouche fermée.
const SMOOTHING_FRAMES: usize = 1;

/// Enveloppe de volume d'une voix : une valeur de 0 (silence) à 1 (le plus fort) par image de film à `fps`.
/// Le 95e centile sert de plein volume : un claquement isolé ne rend pas toute la parole timide. Lissée sur trois images.
pub fn envelope(samples: &[i16], fps: f64) -> Vec<f64> {
    let per_frame = ((SAMPLE_RATE as f64 / fps).round() as usize).max(1);
    let rms: Vec<f64> = samples.chunks(per_frame).map(|c| (c.iter().map(|s| (*s as f64).powi(2)).sum::<f64>() / c.len() as f64).sqrt()).collect();
    if rms.is_empty() { return vec![]; }
    let mut sorted = rms.clone();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let full = sorted[((sorted.len() - 1) as f64 * 0.95) as usize].max(1.0);
    let normalised: Vec<f64> = rms.iter().map(|r| (r / full).clamp(0.0, 1.0)).collect();
    (0..normalised.len()).map(|i| {
        let window = &normalised[i.saturating_sub(SMOOTHING_FRAMES)..(i + SMOOTHING_FRAMES + 1).min(normalised.len())];
        (window.iter().sum::<f64>() / window.len() as f64 * 1000.0).round() / 1000.0
    }).collect()
}

/// Enveloppe d'un fichier son du Studio (WAV de `voice_say`, ou toute piste son), prête pour la bouche d'un personnage.
#[tauri::command(async)]
pub fn studio_voice_envelope(root: String, rel: String, fps: Option<f64>) -> Result<Vec<f64>, String> {
    let source = safe_join(&root, &rel)?;
    let fps = fps.filter(|f| f.is_finite()).unwrap_or(15.0).clamp(MIN_FPS, MAX_FPS);
    let mut child = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(&source).args(["-vn", "-ac", "1", "-ar", &SAMPLE_RATE.to_string(), "-f", "s16le", "-"])
        .stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|_| "ffmpeg est introuvable.".to_string())?;
    let mut raw = Vec::new();
    child.stdout.take().ok_or("ffmpeg sans sortie")?.read_to_end(&mut raw).map_err(|e| e.to_string())?;
    if !child.wait().map_err(|e| e.to_string())?.success() || raw.len() < 4 { return Err("Ce fichier n'a pas de son lisible.".into()); }
    let samples: Vec<i16> = raw.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]])).collect();
    Ok(envelope(&samples, fps))
}

fn clean_name(name: &str) -> String {
    let n: String = name.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect::<String>().split('-').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("-");
    if n.is_empty() { "personnage".into() } else { n.chars().take(40).collect() }
}

/// Assemble les images `f%05d.png` du dossier de séquence en un clip 1080 × 1920 à 30 i/s, avec la voix si elle est donnée (le clip dure autant que la voix).
/// Le dossier de séquence est supprimé ensuite. Rend le chemin du clip dans le Studio.
#[tauri::command(async)]
pub fn studio_clip_encode(root: String, dir: String, fps: f64, audio: Option<String>, name: String) -> Result<String, String> {
    if !seq_dir_ok(&dir) { return Err("Dossier de séquence refusé.".into()); }
    let fps = if fps.is_finite() { fps.clamp(MIN_FPS, MAX_FPS) } else { 15.0 };
    let folder = Path::new(&root).join(&dir);
    if !folder.join("f00000.png").is_file() { return Err("Aucune image reçue pour ce clip.".into()); }
    init(&root)?;
    let out_dir = Path::new(&root).join("rush").join("personnages");
    std::fs::create_dir_all(&out_dir).map_err(|e| e.to_string())?;
    let target = free(&out_dir, &format!("{}.mp4", clean_name(&name)));
    let encoder = video_encoder(23, OUT_WIDTH, OUT_HEIGHT)?;
    let mut run = cmd("ffmpeg");
    run.args(["-hide_banner", "-loglevel", "error", "-y", "-framerate", &format!("{fps}"), "-i"]).arg(folder.join("f%05d.png"));
    if let Some(rel) = &audio { run.arg("-i").arg(safe_join(&root, rel)?); }
    run.args(["-vf", &format!("scale={OUT_WIDTH}:{OUT_HEIGHT}:flags=lanczos:out_range=tv,fps={OUT_FPS},format=yuv420p"), "-c:v"]).args(&encoder.args);
    if audio.is_some() { run.args(["-c:a", "aac", "-b:a", "160k", "-shortest"]); } else { run.arg("-an"); }
    run.args(["-movflags", "+faststart"]).arg(&target);
    let done = run.output().map_err(|_| "ffmpeg est introuvable.".to_string())?;
    let _ = std::fs::remove_dir_all(&folder);
    if !done.status.success() {
        let _ = std::fs::remove_file(&target);
        return Err(format!("Le clip n'a pas pu être assemblé : {}", String::from_utf8_lossy(&done.stderr).lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("raison inconnue")));
    }
    Ok(format!("rush/personnages/{}", target.file_name().and_then(|n| n.to_str()).unwrap_or("clip.mp4")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(seconds: f64, amplitude: f64) -> Vec<i16> {
        (0..(SAMPLE_RATE as f64 * seconds) as usize).map(|i| ((i as f64 * 0.3).sin() * amplitude) as i16).collect()
    }

    #[test]
    fn l_enveloppe_distingue_le_silence_de_la_parole() {
        let mut samples = tone(1.0, 12_000.0);
        samples.extend(vec![0i16; SAMPLE_RATE]);
        samples.extend(tone(1.0, 12_000.0));
        let env = envelope(&samples, 15.0);
        assert_eq!(env.len(), 45);
        assert!(env[5] > 0.7 && env[22] < 0.05 && env[38] > 0.7, "{env:?}");
        assert!(env.iter().all(|v| (0.0..=1.0).contains(v)));
    }

    #[test]
    fn un_son_vide_ou_muet_ne_plante_pas() {
        assert!(envelope(&[], 15.0).is_empty());
        assert!(envelope(&vec![0i16; SAMPLE_RATE], 15.0).iter().all(|v| *v == 0.0));
    }

    #[test]
    fn nom_de_clip_sur() {
        assert_eq!(clean_name("Léa & Max : scène 1"), "L-a-Max-sc-ne-1");
        assert_eq!(clean_name("???"), "personnage");
    }

    #[test]
    fn assemble_des_images_et_la_voix_en_un_clip() {
        let d = std::env::temp_dir().join(format!("vh-charclip-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let root = d.to_string_lossy().to_string();
        let dir = "rendus/.seq-essai";
        std::fs::create_dir_all(d.join(dir)).unwrap();
        // 6 images produites par ffmpeg lui-même (un dégradé qui change)
        let made = cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=270x480:rate=15:duration=0.4", "-start_number", "0"]).arg(d.join(dir).join("f%05d.png")).output().unwrap();
        assert!(made.status.success());
        std::fs::create_dir_all(d.join("sons/voix")).unwrap();
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "sine=duration=0.4"]).arg(d.join("sons/voix/v.wav")).output().unwrap().status.success());
        let rel = studio_clip_encode(root.clone(), dir.into(), 15.0, Some("sons/voix/v.wav".into()), "Léa dit bonjour".into()).unwrap();
        assert_eq!(rel, "rush/personnages/L-a-dit-bonjour.mp4");
        assert!(!d.join(dir).exists(), "la séquence est supprimée");
        let probe = cmd("ffprobe").args(["-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0"]).arg(d.join(&rel)).output().unwrap();
        let text = String::from_utf8_lossy(&probe.stdout).to_string();
        assert!(text.contains("1080,1920") && text.contains("aac"), "{text}");
        assert!(studio_clip_encode(root, "rendus/.seq-absent".into(), 15.0, None, "x".into()).unwrap_err().contains("Aucune image"));
        let _ = std::fs::remove_dir_all(&d);
    }
}
