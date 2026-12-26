//! Installation du Studio : prépare vraiment ce dont il a besoin et dit, étape par étape, ce qui manque.
//! Rien n'est téléchargé : les composants viennent avec l'installeur (ffmpeg, ffprobe, Tesseract et leurs licences) ; cet écran les contrôle,
//! fait un vrai export H.264 d'essai, et consigne la version de chaque composant dans `composants.json` (dossier de données de l'app).
//! Relancer l'installation est sans danger : elle ne fait que relire, essayer et réécrire ce fichier.
use crate::studio::{cmd, pick_encoder};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// Filtres ffmpeg que le Studio utilise déjà (même liste que `scripts/ffmpeg-filtres.mjs`).
const REQUIRED_FILTERS: &[&str] = &["xfade", "sidechaincompress", "loudnorm", "ebur128", "silencedetect", "freezedetect", "volumedetect", "eq", "colorbalance", "showwavespic", "showspectrumpic", "zoompan", "overlay", "scale", "tile"];

#[derive(Serialize, Debug, PartialEq)]
pub struct InstallStep { pub id: &'static str, pub label: &'static str, pub ok: bool, pub optional: bool, pub detail: String }

#[derive(Serialize, Debug, PartialEq)]
pub struct InstallReport { pub ready: bool, pub steps: Vec<InstallStep> }

impl InstallReport {
    fn from(steps: Vec<InstallStep>) -> Self { InstallReport { ready: steps.iter().all(|s| s.ok || s.optional), steps } }
}

fn step(id: &'static str, label: &'static str, outcome: Result<String, String>) -> InstallStep {
    match outcome { Ok(detail) => InstallStep { id, label, ok: true, optional: false, detail }, Err(detail) => InstallStep { id, label, ok: false, optional: false, detail } }
}

/// Un composant dont l'absence ne bloque pas le Studio : l'étape reste rouge pour le dire, mais le bilan reste prêt.
fn optional_step(id: &'static str, label: &'static str, outcome: Result<String, String>) -> InstallStep {
    InstallStep { optional: true, ..step(id, label, outcome) }
}

/// Les filtres demandés qui ne figurent pas dans la sortie de `ffmpeg -filters` (le nom est le deuxième mot de chaque ligne).
pub fn missing_filters(listing: &str, required: &[&str]) -> Vec<String> {
    let have: std::collections::HashSet<&str> = listing.lines().filter_map(|l| l.split_whitespace().nth(1)).collect();
    required.iter().filter(|f| !have.contains(*f)).map(|f| f.to_string()).collect()
}

fn run_stdout(bin: &str, args: &[&str]) -> Result<String, String> {
    let out = cmd(bin).args(args).output().map_err(|_| format!("{bin} est introuvable sur cet ordinateur"))?;
    if !out.status.success() { return Err(format!("{bin} ne répond pas correctement")); }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

fn first_line(text: &str) -> String { text.lines().next().unwrap_or("").to_string() }

fn check_folder(app: tauri::AppHandle) -> Result<String, String> {
    let info = crate::studiofs::studio_dir_get(app)?;
    Ok(info.dir)
}

fn check_ffmpeg() -> Result<String, String> { run_stdout("ffmpeg", &["-hide_banner", "-version"]).map(|t| first_line(&t)) }

fn check_ffprobe() -> Result<String, String> { run_stdout("ffprobe", &["-hide_banner", "-version"]).map(|t| first_line(&t)) }

fn check_filters() -> Result<String, String> {
    let listing = run_stdout("ffmpeg", &["-hide_banner", "-filters"])?;
    let missing = missing_filters(&listing, REQUIRED_FILTERS);
    if missing.is_empty() { Ok(format!("{} filtres indispensables présents", REQUIRED_FILTERS.len())) } else { Err(format!("Filtres manquants : {}", missing.join(", "))) }
}

/// Tesseract livré (ou installé) et ses langues anglais et français : sans lui, la lecture du texte à l'écran est désactivée, rien d'autre.
fn check_tesseract() -> Result<String, String> {
    let program = crate::ocr::candidates().into_iter().find(|c| cmd_ok(c, &["--version"])).ok_or("Tesseract est absent : la lecture du texte à l'écran est désactivée")?;
    let version = run_stdout(&program, &["--version"]).or_else(|_| run_stderr(&program, &["--version"]))?;
    let languages = run_stdout(&program, &["--list-langs"]).or_else(|_| run_stderr(&program, &["--list-langs"])).unwrap_or_default();
    let missing: Vec<&str> = ["eng", "fra"].into_iter().filter(|l| !languages.lines().any(|x| x.trim() == *l)).collect();
    if missing.is_empty() { Ok(first_line(&version)) } else { Err(format!("Langues manquantes pour Tesseract : {}", missing.join(", "))) }
}

fn cmd_ok(bin: &str, args: &[&str]) -> bool { cmd(bin).args(args).output().map(|o| o.status.success()).unwrap_or(false) }

/// Certains programmes (Tesseract) répondent sur la sortie d'erreur.
fn run_stderr(bin: &str, args: &[&str]) -> Result<String, String> {
    let out = cmd(bin).args(args).output().map_err(|_| format!("{bin} est introuvable sur cet ordinateur"))?;
    Ok(String::from_utf8_lossy(&out.stderr).to_string())
}

/// Au moins une voix française installée dans Windows : sans elle, la voix off locale est indisponible.
/// La règle « passer par Vaultimate et ses outils » est-elle posée chez l'IA de l'utilisateur (posée à la connexion, jamais sans son geste) ?
fn check_ai_rule() -> Result<String, String> {
    match crate::direct::memory_status() {
        Ok(true) => Ok("la règle est posée : l'IA connectée passe par les outils du Studio".into()),
        Ok(false) => Err("pas encore posée : connecte ton IA (Connecteurs, en un clic) pour qu'elle reçoive la règle d'utiliser les outils du Studio".into()),
        Err(e) => Err(format!("illisible : {e}")),
    }
}
fn check_voice() -> Result<String, String> {
    let voices = crate::voiceover::installed_voices()?;
    voices.iter().find(|v| v.culture.starts_with("fr")).map(|v| v.name.clone())
        .ok_or_else(|| "Aucune voix française dans Windows : Paramètres › Heure et langue › Voix › Ajouter des voix.".to_string())
}

const TEST_WIDTH: u32 = 540;
const TEST_HEIGHT: u32 = 960;

/// Encode une seconde de vertical avec son, par l'encodeur que le Studio choisirait, et relit le résultat avec ffprobe : ce que fera chaque export, en petit.
fn check_export(folder: &Path) -> Result<String, String> {
    let encoders = run_stdout("ffmpeg", &["-hide_banner", "-encoders"])?;
    let encoder = pick_encoder(&encoders, 23, TEST_WIDTH, TEST_HEIGHT).ok_or("Ce ffmpeg n'a aucun encodeur H.264 (x264, Media Foundation, NVENC, Quick Sync ou OpenH264) : l'export est impossible")?;
    let file = folder.join(format!("essai-h264-{}.mp4", std::process::id()));
    let size = format!("testsrc2=size={TEST_WIDTH}x{TEST_HEIGHT}:rate=30:duration=1");
    let mut args: Vec<String> = ["-hide_banner", "-y", "-f", "lavfi", "-i", size.as_str(), "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-vf", "format=yuv420p", "-c:v"].map(String::from).into();
    args.extend(encoder.args.iter().cloned());
    args.extend(["-c:a", "aac", "-shortest"].map(String::from));
    args.push(file.to_string_lossy().to_string());
    let encoded = cmd("ffmpeg").args(&args).output().map_err(|e| format!("ffmpeg n'a pas démarré : {e}"));
    let verdict = encoded.and_then(|out| {
        if out.status.success() { return Ok(()); }
        let log = String::from_utf8_lossy(&out.stderr);
        Err(format!("L'encodeur {} a échoué : {}", encoder.name, log.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("raison inconnue")))
    }).and_then(|()| {
        let probe = run_stdout("ffprobe", &["-v", "error", "-show_entries", "stream=codec_name,pix_fmt", "-of", "csv=p=0", &file.to_string_lossy()])?;
        if probe.contains("h264") && probe.contains("yuv420p") && probe.contains("aac") { Ok(format!("export H.264 + AAC réussi avec {}", encoder.name)) } else { Err(format!("Le fichier d'essai n'est pas du H.264/AAC en yuv420p : {}", probe.trim().replace('\n', " ; "))) }
    });
    let _ = std::fs::remove_file(&file);
    verdict
}

/// Une ligne par composant, à relire pour un rapport de bug : `nom : version`.
pub fn versions_json(entries: &[(&str, &Result<String, String>)]) -> String {
    let rows: Vec<String> = entries.iter().map(|(name, outcome)| {
        let value = match outcome { Ok(v) => v.as_str(), Err(_) => "absent" };
        format!("  {}: {}", serde_json::to_string(name).unwrap_or_default(), serde_json::to_string(value).unwrap_or_default())
    }).collect();
    format!("{{\n{}\n}}\n", rows.join(",\n"))
}

fn write_versions(app: &tauri::AppHandle, entries: &[(&str, &Result<String, String>)]) {
    use tauri::Manager;
    let Ok(dir) = app.path().app_data_dir() else { return };
    let file: PathBuf = dir.join("composants.json");
    if std::fs::create_dir_all(&dir).is_ok() { let _ = std::fs::write(file, versions_json(entries)); }
}

#[tauri::command(async)]
pub fn studio_install(app: tauri::AppHandle) -> InstallReport {
    let folder = check_folder(app.clone());
    let ffmpeg = check_ffmpeg();
    let ffprobe = check_ffprobe();
    let ffmpeg_ok = ffmpeg.is_ok();
    let filters = if ffmpeg_ok { check_filters() } else { Err("Vérifiable une fois ffmpeg disponible".into()) };
    let export = match (&folder, ffmpeg_ok && ffprobe.is_ok()) {
        (Ok(dir), true) => check_export(Path::new(dir)),
        _ => Err("Vérifiable une fois le dossier du Studio, ffmpeg et ffprobe disponibles".into()),
    };
    let tesseract = check_tesseract();
    let transcription = match &folder { Ok(dir) => crate::transcribe::readiness(dir), Err(_) => Err("Vérifiable une fois le dossier du Studio prêt".into()) };
    let voice = check_voice();
    write_versions(&app, &[("ffmpeg", &ffmpeg), ("ffprobe", &ffprobe), ("tesseract", &tesseract), ("export", &export), ("transcription", &transcription), ("voix", &voice)]);
    InstallReport::from(vec![
        step("dossier", "Dossier du Studio", folder),
        step("ffmpeg", "ffmpeg (montage et rendu)", ffmpeg),
        step("ffprobe", "ffprobe (lecture des vidéos)", ffprobe),
        step("filtres", "Filtres de montage", filters),
        step("export", "Export H.264 d'essai", export),
        optional_step("tesseract", "Tesseract (lecture du texte à l'écran)", tesseract),
        optional_step("ia", "Règle donnée à l'IA (passer par les outils du Studio)", check_ai_rule()),
        optional_step("voix", "Voix off locale (voix française de Windows)", voice),
        optional_step("transcription", "Transcription locale (whisper.cpp et son modèle)", transcription),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    const LISTING: &str = "Filters:\n T.. xfade             VV->V      Cross fade.\n ... eq                V->V       Adjust brightness.\n ... scale             V->V       Scale the input video.\n";

    #[test]
    fn missing_filters_lists_only_the_absent_ones() {
        assert_eq!(missing_filters(LISTING, &["xfade", "eq", "loudnorm", "zoompan"]), vec!["loudnorm", "zoompan"]);
    }

    #[test]
    fn missing_filters_is_empty_when_everything_is_there() {
        assert!(missing_filters(LISTING, &["xfade", "scale"]).is_empty());
    }

    #[test]
    fn missing_filters_ignores_the_header_and_partial_names() {
        assert_eq!(missing_filters(LISTING, &["Filters:", "scal"]), vec!["Filters:", "scal"]);
    }

    #[test]
    fn report_is_ready_only_when_every_step_passed() {
        let passed = || step("a", "A", Ok("bon".into()));
        let failed = || step("b", "B", Err("absent".into()));
        assert!(InstallReport::from(vec![passed()]).ready);
        assert!(!InstallReport::from(vec![passed(), failed()]).ready);
    }

    #[test]
    fn export_test_encodes_and_reads_back_a_real_file() {
        let dir = std::env::temp_dir().join(format!("vh-install-export-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let outcome = check_export(&dir);
        let leftovers = std::fs::read_dir(&dir).unwrap().count();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(outcome.as_ref().is_ok_and(|m| m.contains("H.264")), "{outcome:?}");
        assert_eq!(leftovers, 0, "le fichier d'essai est supprimé");
    }

    #[test]
    fn an_optional_step_never_blocks_the_report() {
        let passed = step("a", "A", Ok("bon".into()));
        let optional_failed = optional_step("o", "O", Err("absent".into()));
        let report = InstallReport::from(vec![passed, optional_failed]);
        assert!(report.ready);
        assert!(!report.steps[1].ok && report.steps[1].optional);
    }

    #[test]
    fn versions_file_lists_every_component_and_marks_the_absent_ones() {
        let present: Result<String, String> = Ok("ffmpeg version 7.1.1".into());
        let absent: Result<String, String> = Err("introuvable".into());
        let text = versions_json(&[("ffmpeg", &present), ("tesseract", &absent)]);
        let parsed: serde_json::Value = serde_json::from_str(&text).expect("JSON valide");
        assert_eq!(parsed["ffmpeg"], "ffmpeg version 7.1.1");
        assert_eq!(parsed["tesseract"], "absent");
    }

    #[test]
    fn required_filters_match_the_ffmpeg_check_script() {
        let script = include_str!("../../../scripts/ffmpeg-filtres.mjs");
        let line = script.lines().find(|l| l.starts_with("export const REQUIRED")).expect("liste REQUIRED du script");
        for f in REQUIRED_FILTERS { assert!(line.contains(&format!("'{f}'")), "{f} absent du script"); }
        assert_eq!(line.matches('\'').count(), REQUIRED_FILTERS.len() * 2, "même nombre de filtres des deux côtés");
    }
}
