//! Musique de fond synthétisée ici, note par note, sans aucun échantillon ni piste de tiers : aucune licence à gérer.
//! Quatre ambiances (calme, energique, suspense, joyeux), un tempo réglable, une durée de 10 à 180 s ; toujours le même résultat pour les mêmes réglages.
//! Écrite en WAV 44,1 kHz stéréo dans `sons/musiques/`, jamais par-dessus un fichier existant.
use crate::studiofs::{free, init};
use serde::Serialize;
use std::f64::consts::PI;
use std::path::Path;

const SAMPLE_RATE: u32 = 44_100;
const MIN_SECONDS: f64 = 10.0;
const MAX_SECONDS: f64 = 180.0;
const MIN_BPM: f64 = 60.0;
const MAX_BPM: f64 = 180.0;
const MASTER_GAIN: f64 = 0.8;
/// Style : (nom, tempo par défaut, accords en demi-tons au-dessus de la tonique, majeur ?)
const STYLES: &[(&str, f64, bool)] = &[("calme", 78.0, false), ("energique", 124.0, false), ("suspense", 90.0, false), ("joyeux", 112.0, true)];
const MINOR_PROGRESSION: [[i32; 3]; 4] = [[0, 3, 7], [-4, 0, 3], [-2, 2, 5], [-5, -1, 2]];
const MAJOR_PROGRESSION: [[i32; 3]; 4] = [[0, 4, 7], [-3, 0, 4], [-7, -3, 0], [-5, -1, 2]];
const ROOT_HZ: f64 = 220.0;

#[derive(Serialize, Debug)]
pub struct Composed { pub path: String, pub seconds: f64, pub bpm: f64, pub style: String }

pub fn styles() -> Vec<&'static str> { STYLES.iter().map(|s| s.0).collect() }

fn hz(semitones: i32) -> f64 { ROOT_HZ * 2f64.powf(semitones as f64 / 12.0) }

/// Petit générateur pseudo-aléatoire (xorshift) : le bruit des charleys est le même à chaque fois.
struct Noise(u64);
impl Noise {
    fn next(&mut self) -> f64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; (self.0 >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0 }
}

struct Mix { left: Vec<f64>, right: Vec<f64> }
impl Mix {
    fn new(seconds: f64) -> Self { let n = (seconds * SAMPLE_RATE as f64) as usize; Mix { left: vec![0.0; n], right: vec![0.0; n] } }
    fn add(&mut self, at_seconds: f64, pan: f64, sound: impl Fn(f64) -> f64, length: f64) {
        let start = (at_seconds * SAMPLE_RATE as f64) as usize;
        let count = (length * SAMPLE_RATE as f64) as usize;
        let (gain_left, gain_right) = ((1.0 - pan).min(1.0), (1.0 + pan).min(1.0));
        for i in 0..count {
            let Some(slot) = self.left.get_mut(start + i) else { break };
            let value = sound(i as f64 / SAMPLE_RATE as f64);
            *slot += value * gain_left;
            self.right[start + i] += value * gain_right;
        }
    }
}

fn envelope(t: f64, attack: f64, length: f64) -> f64 {
    let release = (length - t).max(0.0) / length.max(1e-6);
    (t / attack).min(1.0) * release
}

/// Note douce (deux sinus légèrement désaccordés) pour les nappes et les arpèges.
fn tone(freq: f64, gain: f64, attack: f64, length: f64) -> impl Fn(f64) -> f64 {
    move |t| gain * envelope(t, attack, length) * ((2.0 * PI * freq * t).sin() + 0.6 * (2.0 * PI * freq * 1.004 * t).sin() + 0.25 * (4.0 * PI * freq * t).sin()) / 1.85
}
fn kick(t: f64) -> f64 { 0.9 * (2.0 * PI * (45.0 + 110.0 * (-t * 30.0).exp()) * t).sin() * (-t * 7.0).exp() }
fn hat(seed: u64) -> impl Fn(f64) -> f64 { move |t| { let mut n = Noise(seed ^ (t * 1e6) as u64 | 1); 0.22 * n.next() * (-t * 90.0).exp() } }
fn clap(seed: u64) -> impl Fn(f64) -> f64 { move |t| { let mut n = Noise(seed ^ (t * 1e6) as u64 | 1); 0.35 * n.next() * (-t * 28.0).exp() } }

/// Compose `seconds` de musique : nappe d'accords, basse, et selon l'ambiance batterie ou arpège.
pub fn compose(style: &str, bpm: f64, seconds: f64) -> Result<(Vec<f64>, Vec<f64>), String> {
    let (_, _, major) = *STYLES.iter().find(|s| s.0 == style).ok_or_else(|| format!("Ambiance inconnue : {style}. Choix : {}", styles().join(", ")))?;
    let beat = 60.0 / bpm;
    let bar = beat * 4.0;
    let progression = if major { &MAJOR_PROGRESSION } else { &MINOR_PROGRESSION };
    let mut mix = Mix::new(seconds);
    let bars = (seconds / bar).ceil() as usize;
    for b in 0..bars {
        let start = b as f64 * bar;
        let chord = progression[b % progression.len()];
        let pad_gain = if style == "suspense" { 0.10 } else { 0.14 };
        for (k, note) in chord.iter().enumerate() { mix.add(start, (k as f64 - 1.0) * 0.4, tone(hz(*note), pad_gain, bar * 0.35, bar * 1.05), bar * 1.05); }
        mix.add(start, 0.0, tone(hz(chord[0] - 12), 0.26, 0.02, bar * 0.95), bar * 0.95);
        match style {
            "energique" | "joyeux" => for s in 0..16 {
                let at = start + s as f64 * beat / 4.0;
                if s % 4 == 0 { mix.add(at, 0.0, kick, 0.5); }
                if s % 2 == 0 && s % 4 != 0 || s % 4 == 2 { mix.add(at, if s % 8 < 4 { -0.3 } else { 0.3 }, hat((b * 16 + s) as u64 + 7), 0.12); }
                if style == "joyeux" && s % 8 == 4 { mix.add(at, 0.0, clap((b * 16 + s) as u64 + 99), 0.25); }
                if s % 2 == 0 { mix.add(at, if s % 4 == 0 { -0.5 } else { 0.5 }, tone(hz(chord[(s / 2) % 3] + 12), 0.11, 0.004, beat * 0.45), beat * 0.45); }
            },
            "calme" => for s in 0..8 { mix.add(start + s as f64 * beat / 2.0, if s % 2 == 0 { -0.5 } else { 0.5 }, tone(hz(chord[s % 3] + 12), 0.08, 0.01, beat * 1.2), beat * 1.2); },
            _ => for s in 0..4 { mix.add(start + s as f64 * beat, 0.0, kick, 0.5); },
        }
    }
    let fade = 0.05 * SAMPLE_RATE as f64;
    let n = mix.left.len();
    let peak = mix.left.iter().chain(mix.right.iter()).fold(1e-9f64, |a, x| a.max(x.abs()));
    let scale = MASTER_GAIN / peak.max(MASTER_GAIN);
    for channel in [&mut mix.left, &mut mix.right] {
        for (i, x) in channel.iter_mut().enumerate() {
            let edge = (i as f64 / fade).min(((n - i) as f64) / fade).min(1.0);
            *x *= scale * edge;
        }
    }
    Ok((mix.left, mix.right))
}

pub fn wav_bytes(left: &[f64], right: &[f64]) -> Vec<u8> {
    let data_len = (left.len() * 4) as u32;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF"); out.extend_from_slice(&(36 + data_len).to_le_bytes()); out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes()); out.extend_from_slice(&1u16.to_le_bytes()); out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&SAMPLE_RATE.to_le_bytes()); out.extend_from_slice(&(SAMPLE_RATE * 4).to_le_bytes()); out.extend_from_slice(&4u16.to_le_bytes()); out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data"); out.extend_from_slice(&data_len.to_le_bytes());
    for (l, r) in left.iter().zip(right) { for x in [l, r] { out.extend_from_slice(&((x.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes()); } }
    out
}

/// Compose une musique de fond et la range dans `sons/musiques/`. Durée 10 à 180 s, tempo 60 à 180 (par défaut celui de l'ambiance).
#[tauri::command(async)]
pub fn studio_music(root: String, style: String, seconds: Option<f64>, bpm: Option<f64>) -> Result<Composed, String> {
    let default_bpm = STYLES.iter().find(|s| s.0 == style).map(|s| s.1).ok_or_else(|| format!("Ambiance inconnue : {style}. Choix : {}", styles().join(", ")))?;
    let bpm = bpm.filter(|b| b.is_finite()).unwrap_or(default_bpm).clamp(MIN_BPM, MAX_BPM);
    let seconds = seconds.filter(|s| s.is_finite()).unwrap_or(30.0).clamp(MIN_SECONDS, MAX_SECONDS);
    let (left, right) = compose(&style, bpm, seconds)?;
    init(&root)?;
    let folder = Path::new(&root).join("sons").join("musiques");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let target = free(&folder, &format!("{style}-{}bpm.wav", bpm.round() as u32));
    std::fs::write(&target, wav_bytes(&left, &right)).map_err(|e| format!("Écriture impossible : {e}"))?;
    Ok(Composed { path: format!("sons/musiques/{}", target.file_name().and_then(|n| n.to_str()).unwrap_or("musique.wav")), seconds, bpm, style })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn la_duree_et_le_niveau_sont_ceux_demandes() {
        for style in styles() {
            let (l, r) = compose(style, 100.0, 10.0).unwrap();
            assert_eq!(l.len(), 441_000, "{style}");
            let peak = l.iter().chain(&r).fold(0.0f64, |a, x| a.max(x.abs()));
            assert!(peak > 0.1 && peak <= MASTER_GAIN + 1e-9, "{style} : crête {peak}");
        }
    }

    #[test]
    fn memes_reglages_memes_notes() {
        assert_eq!(compose("energique", 124.0, 10.0).unwrap().0, compose("energique", 124.0, 10.0).unwrap().0);
        assert_ne!(compose("calme", 78.0, 10.0).unwrap().0, compose("joyeux", 78.0, 10.0).unwrap().0);
    }

    #[test]
    fn ambiance_inconnue_refusee_avec_la_liste() {
        assert!(compose("rock", 100.0, 10.0).unwrap_err().contains("calme"));
    }

    #[test]
    fn le_fichier_est_un_wav_lisible_par_ffprobe() {
        let d = std::env::temp_dir().join(format!("vh-musique-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let made = studio_music(d.to_string_lossy().to_string(), "suspense".into(), Some(12.0), Some(90.0)).unwrap();
        assert_eq!(made.path, "sons/musiques/suspense-90bpm.wav");
        let again = studio_music(d.to_string_lossy().to_string(), "suspense".into(), Some(12.0), Some(90.0)).unwrap();
        assert_eq!(again.path, "sons/musiques/suspense-90bpm-2.wav", "jamais d'écrasement");
        let out = crate::studio::cmd("ffprobe").args(["-v", "error", "-show_entries", "stream=codec_name,sample_rate,channels:format=duration", "-of", "default=nw=1"]).arg(d.join(&made.path)).output().unwrap();
        let text = String::from_utf8_lossy(&out.stdout).to_string();
        assert!(text.contains("pcm_s16le") && text.contains("sample_rate=44100") && text.contains("channels=2") && text.contains("duration=12.0"), "{text}");
        let _ = std::fs::remove_dir_all(&d);
    }
}
