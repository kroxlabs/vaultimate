//! Voix off locale : les voix de synthèse déjà installées dans Windows (SAPI, par exemple « Microsoft Hortense » en français) lisent un texte
//! et écrivent un fichier WAV dans `sons/voix/` du Studio. Aucun service extérieur, aucune voix à télécharger, rien ne quitte l'ordinateur.
//! Le texte passe par une variable d'environnement, jamais dans la ligne de commande : pas d'injection possible.
use crate::studio::{cmd, parse_probe};
use crate::studiofs::{free, init};
use serde::Serialize;
use std::path::Path;

const MAX_TEXT_CHARS: usize = 5000;
const MIN_RATE: i32 = -5;
const MAX_RATE: i32 = 5;
const VOICE_DIR: &str = "sons/voix";

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct Voice { pub name: String, pub culture: String }

#[derive(Serialize, Debug)]
pub struct Spoken { pub rel: String, pub voice: String, pub duration: f64 }

const LIST_SCRIPT: &str = "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo.Name + '|' + $_.VoiceInfo.Culture.Name }";
const SPEAK_SCRIPT: &str = "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; if ($env:VH_VOICE) { $s.SelectVoice($env:VH_VOICE) }; $s.Rate = [int]$env:VH_RATE; $s.SetOutputToWaveFile($env:VH_OUT); $s.Speak($env:VH_TEXT); $s.Dispose()";

fn powershell() -> std::process::Command {
    let mut c = cmd("powershell");
    c.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command"]);
    c
}

pub fn parse_voices(output: &str) -> Vec<Voice> {
    output.lines().filter_map(|l| l.trim().split_once('|')).filter(|(n, c)| !n.is_empty() && !c.is_empty()).map(|(n, c)| Voice { name: n.to_string(), culture: c.to_string() }).collect()
}

/// La voix à utiliser : celle demandée si elle est installée, sinon la première voix de la langue, sinon une erreur qui liste ce qui existe.
pub fn choose_voice(voices: &[Voice], wanted: Option<&str>, language: &str) -> Result<Voice, String> {
    let wanted = wanted.map(str::trim).filter(|w| !w.is_empty());
    if let Some(name) = wanted {
        return voices.iter().find(|v| v.name.eq_ignore_ascii_case(name)).cloned()
            .ok_or_else(|| format!("Voix « {name} » introuvable. Voix installées : {}.", voices.iter().map(|v| format!("{} ({})", v.name, v.culture)).collect::<Vec<_>>().join(", ")));
    }
    voices.iter().find(|v| v.culture.to_ascii_lowercase().starts_with(&language.to_ascii_lowercase())).cloned()
        .ok_or_else(|| format!("Aucune voix « {language} » n'est installée dans Windows. Ajoute-la : Paramètres › Heure et langue › Voix. Voix présentes : {}.", voices.iter().map(|v| v.name.as_str()).collect::<Vec<_>>().join(", ")))
}

fn slug(text: &str) -> String {
    let s: String = text.chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' }).collect();
    let s = s.split('-').filter(|p| !p.is_empty()).take(6).collect::<Vec<_>>().join("-");
    if s.is_empty() { "voix".into() } else { s.chars().take(40).collect() }
}

pub fn installed_voices() -> Result<Vec<Voice>, String> {
    let out = powershell().arg(LIST_SCRIPT).output().map_err(|_| "PowerShell est introuvable : la voix off locale demande Windows.".to_string())?;
    if !out.status.success() { return Err("Les voix de Windows n'ont pas pu être listées.".into()); }
    Ok(parse_voices(&String::from_utf8_lossy(&out.stdout)))
}

#[tauri::command(async)]
pub fn studio_voice_list() -> Result<Vec<Voice>, String> { installed_voices() }

/// Lit `text` avec une voix installée et range le WAV dans `sons/voix/`. `rate` va de -5 (lent) à 5 (rapide).
#[tauri::command(async)]
pub fn studio_voice_say(root: String, text: String, voice: Option<String>, language: Option<String>, rate: Option<i32>) -> Result<Spoken, String> {
    let text = text.trim().to_string();
    if text.is_empty() { return Err("Le texte à dire est vide.".into()); }
    if text.chars().count() > MAX_TEXT_CHARS { return Err(format!("Texte trop long ({} caractères, au plus {MAX_TEXT_CHARS}) : coupe-le en plusieurs répliques.", text.chars().count())); }
    let rate = rate.unwrap_or(0).clamp(MIN_RATE, MAX_RATE);
    let chosen = choose_voice(&installed_voices()?, voice.as_deref(), language.as_deref().unwrap_or("fr"))?;
    init(&root)?;
    let folder = Path::new(&root).join(VOICE_DIR);
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let target = free(&folder, &format!("{}.wav", slug(&text)));
    let done = powershell().arg(SPEAK_SCRIPT).env("VH_TEXT", &text).env("VH_VOICE", &chosen.name).env("VH_RATE", rate.to_string()).env("VH_OUT", &target).output()
        .map_err(|_| "PowerShell est introuvable.".to_string())?;
    if !done.status.success() || !target.is_file() {
        let _ = std::fs::remove_file(&target);
        return Err(format!("La voix n'a pas pu lire le texte : {}", String::from_utf8_lossy(&done.stderr).lines().find(|l| !l.trim().is_empty()).unwrap_or("raison inconnue")));
    }
    let probe = cmd("ffprobe").args(["-v", "error", "-print_format", "json", "-show_format", "-show_streams"]).arg(&target).output().ok().and_then(|o| parse_probe(&String::from_utf8_lossy(&o.stdout)).ok());
    let duration = probe.map(|p| p.duration).unwrap_or(0.0);
    if duration <= 0.0 { let _ = std::fs::remove_file(&target); return Err("Le fichier de voix produit est vide.".into()); }
    let rel = format!("{VOICE_DIR}/{}", target.file_name().and_then(|n| n.to_str()).unwrap_or("voix.wav"));
    Ok(Spoken { rel, voice: chosen.name, duration })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn voices() -> Vec<Voice> { parse_voices("Microsoft Hortense Desktop|fr-FR\nMicrosoft Zira Desktop|en-US\n\nbruit sans barre\n") }

    #[test]
    fn lit_la_liste_des_voix() {
        assert_eq!(voices().len(), 2);
        assert_eq!(voices()[0], Voice { name: "Microsoft Hortense Desktop".into(), culture: "fr-FR".into() });
    }

    #[test]
    fn choisit_la_voix_demandee_ou_la_premiere_de_la_langue() {
        assert_eq!(choose_voice(&voices(), None, "fr").unwrap().name, "Microsoft Hortense Desktop");
        assert_eq!(choose_voice(&voices(), Some("microsoft zira desktop"), "fr").unwrap().culture, "en-US");
    }

    #[test]
    fn explique_quand_la_voix_manque() {
        assert!(choose_voice(&voices(), Some("Paul"), "fr").unwrap_err().contains("Voix installées"));
        assert!(choose_voice(&voices(), None, "de").unwrap_err().contains("Paramètres"));
    }

    #[test]
    fn nom_de_fichier_lisible_et_sur() {
        assert_eq!(slug("Salut ! Voici l'histoire de Léa, qui n'a peur de rien"), "salut-voici-l-histoire-de-l");
        assert_eq!(slug("???"), "voix");
    }

    #[cfg(windows)]
    #[test]
    fn une_vraie_voix_ecrit_un_son_dans_le_studio() {
        let Ok(list) = installed_voices() else { return };
        if !list.iter().any(|v| v.culture.starts_with("fr")) { return; }
        let d = std::env::temp_dir().join(format!("vh-voix-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let spoken = studio_voice_say(d.to_string_lossy().to_string(), "Bonjour, ceci est un essai de la voix off.".into(), None, None, Some(0)).unwrap();
        assert!(spoken.rel.starts_with("sons/voix/") && spoken.duration > 1.0, "{spoken:?}");
        assert!(d.join(&spoken.rel).is_file());
        assert!(studio_voice_say(d.to_string_lossy().to_string(), "  ".into(), None, None, None).unwrap_err().contains("vide"));
        let _ = std::fs::remove_dir_all(&d);
    }
}
