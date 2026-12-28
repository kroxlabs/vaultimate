//! Transcription locale : whisper.cpp (programme `whisper-cli`, livré avec l'app) et un modèle `ggml-*.bin` rendent les mots avec leurs instants,
//! sans service extérieur. Le résultat se donne tel quel à `video_captions` (`words`).
//! Rien n'est téléchargé ici : le programme et le modèle viennent avec l'installeur ou le pack Studio (voir `docs/LICENCES-COMPOSANTS.md`).
use crate::studio::{cmd, safe_join};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// Ordre de préférence des modèles : le plus précis d'abord ; « small » comprend bien le français, « base » et « tiny » sont les replis rapides.
const MODEL_ORDER: &[&str] = &["large", "medium", "small", "base", "tiny"];
/// La langue est reconnue à l'écoute, sauf si on la donne.
const DEFAULT_LANGUAGE: &str = "auto";
const MAX_LANGUAGE_LEN: usize = 8;
const PACK_DIR: &str = "packs/whisper";

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct Word { pub w: String, pub t: f64, pub end: f64 }

#[derive(Serialize, Debug)]
pub struct Transcript { pub words: Vec<Word>, pub language: String, pub model: String, pub seconds: f64, /** mots inventés dans un silence ou une musique, retirés */ pub skipped: usize }

/// Le mot se termine juste après son dernier son repéré ; le premier son repéré arrive un peu après le vrai début.
const SOUND_LEAD: f64 = 0.2;
const SOUND_TAIL: f64 = 0.1;

/// Le modèle d'alignement à demander pour ce fichier : sans lui, whisper étale les mots dans les silences.
fn aligner(model: &Path) -> Option<&'static str> {
    let name = model.file_name()?.to_str()?.to_lowercase();
    let english = name.contains(".en");
    Some(match name.trim_start_matches("ggml-") {
        n if n.starts_with("large-v3-turbo") => "large.v3.turbo",
        n if n.starts_with("large-v3") => "large.v3",
        n if n.starts_with("large-v2") => "large.v2",
        n if n.starts_with("large-v1") => "large.v1",
        n if n.starts_with("medium") => if english { "medium.en" } else { "medium" },
        n if n.starts_with("small") => if english { "small.en" } else { "small" },
        n if n.starts_with("base") => if english { "base.en" } else { "base" },
        n if n.starts_with("tiny") => if english { "tiny.en" } else { "tiny" },
        _ => return None,
    })
}

/// Les sons repérés d'un morceau (premier et dernier, en secondes), ponctuation mise à part.
fn sounds(segment: &serde_json::Value) -> Option<(f64, f64)> {
    let times: Vec<f64> = segment["tokens"].as_array()?.iter()
        .filter(|t| t["text"].as_str().is_some_and(|x| !x.starts_with("[_") && x.chars().any(char::is_alphanumeric)))
        .map(|t| t["t_dtw"].as_f64().filter(|v| *v >= 0.0).map(|v| v / 100.0)).collect::<Option<_>>()?;
    Some((*times.first()?, *times.last()?))
}

/// Mots d'une sortie `whisper-cli -ml 1 -oj` : un segment par mot, instants en millisecondes.
/// Un morceau qui ne commence pas par une espace (ponctuation, apostrophe) se recolle au mot d'avant ; les repères entre crochets (`[BLANK_AUDIO]`) sont ignorés.
pub fn parse_words(json: &str, offset_seconds: f64) -> Result<Vec<Word>, String> {
    let value: serde_json::Value = serde_json::from_str(json).map_err(|_| "Sortie de whisper illisible.".to_string())?;
    let segments = value["transcription"].as_array().ok_or("Sortie de whisper sans transcription.")?;
    let mut words: Vec<Word> = Vec::new();
    let mut heard: Vec<Option<(f64, f64)>> = Vec::new();
    for segment in segments {
        let text = segment["text"].as_str().unwrap_or("");
        let trimmed = text.trim();
        if trimmed.is_empty() || (trimmed.starts_with('[') && trimmed.ends_with(']')) || (trimmed.starts_with('(') && trimmed.ends_with(')') && trimmed.len() > 2) { continue; }
        let from = segment["offsets"]["from"].as_f64().unwrap_or(0.0) / 1000.0 + offset_seconds;
        let to = segment["offsets"]["to"].as_f64().unwrap_or(0.0) / 1000.0 + offset_seconds;
        let mark = !trimmed.chars().any(char::is_alphanumeric);
        let glued = (mark || !text.starts_with(' ')) && !words.is_empty();
        if glued {
            if let Some(last) = words.last_mut() {
                if mark && text.starts_with(' ') { last.w.push('\u{a0}'); }
                last.w.push_str(trimmed); last.end = to.max(last.end);
            }
            if let (false, Some(spot)) = (mark, heard.last_mut()) { *spot = spot.zip(sounds(segment)).map(|(a, b)| (a.0, b.1)); }
        } else {
            heard.push(sounds(segment));
            words.push(Word { w: trimmed.to_string(), t: round2(from), end: round2(to.max(from)) });
        }
    }
    if let Some(exact) = heard.into_iter().collect::<Option<Vec<_>>>() {
        let mut floor = 0.0_f64;
        for (word, (first, last)) in words.iter_mut().zip(exact) {
            word.t = (first - SOUND_LEAD).max(floor) + offset_seconds;
            word.end = (last + SOUND_TAIL).max(first) + offset_seconds;
            floor = last;
        }
        for i in 1..words.len() { let next = words[i].t; if words[i - 1].end > next { words[i - 1].end = next; } }
    }
    for word in words.iter_mut() { word.t = round2(word.t); word.end = round2(word.end); }
    Ok(words)
}

fn round2(x: f64) -> f64 { (x * 100.0).round() / 100.0 }

fn exe_dirs() -> Vec<Option<PathBuf>> {
    let exe = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf));
    vec![std::env::var_os("VAULTIMATE_BIN_DIR").map(PathBuf::from), exe.clone(), exe.and_then(|d| d.parent().map(|p| p.join("Resources")))]
}

/// Le programme whisper livré : dossier `whisper/` à côté de l'exécutable.
pub fn find_whisper(dirs: &[Option<PathBuf>]) -> Option<PathBuf> {
    let name = if cfg!(windows) { "whisper-cli.exe" } else { "whisper-cli" };
    dirs.iter().flatten().map(|d| d.join("whisper").join(name)).find(|p| p.is_file())
}

/// Le détecteur de voix livré à côté de whisper : son programme et son modèle (Silero). Absent d'une ancienne installation : on s'en passe.
fn find_detector(dirs: &[Option<PathBuf>]) -> Option<(PathBuf, PathBuf)> {
    let name = if cfg!(windows) { "whisper-vad-speech-segments.exe" } else { "whisper-vad-speech-segments" };
    dirs.iter().flatten().map(|d| d.join("whisper")).map(|d| (d.join(name), d.join("silero-vad.bin"))).find(|(p, m)| p.is_file() && m.is_file())
}

/// « Speech segment 0: start = 432.00, end = 627.00 » (centièmes de seconde) → passages parlés, en secondes. Rien si la sortie n'est pas celle attendue.
fn parse_spans(out: &str) -> Option<Vec<(f64, f64)>> {
    if !out.contains("speech segments") { return None; }
    let after = |l: &str, k: &str| l.split(k).nth(1)?.trim_start_matches([' ', '=']).split([',', ' ']).next()?.parse::<f64>().ok().map(|v| v / 100.0);
    Some(out.lines().filter(|l| l.starts_with("Speech segment ")).filter_map(|l| Some((after(l, "start")?, after(l, "end")?))).collect())
}

/// Les passages parlés d'un WAV 16 kHz.
fn speech_spans(program: &Path, model: &Path, wav: &Path) -> Option<Vec<(f64, f64)>> {
    let done = cmd(&program.to_string_lossy()).arg("-vm").arg(model).arg("-f").arg(wav).args(["-vp", "120", "-np"]).output().ok()?;
    if !done.status.success() { return None; }
    parse_spans(&String::from_utf8_lossy(&done.stdout))
}

/// Dans un silence ou une musique, whisper invente (« Merci d'avoir regardé »). Un mot loin de toute voix est retiré.
/// Au-delà de 4 mots sur 10, c'est le détecteur qui n'entend pas cette voix (un chant, par exemple) : tout est gardé, sauf si l'écoute ne rend que quelques mots.
fn keep_spoken(words: Vec<Word>, spans: &[(f64, f64)], offset: f64) -> (Vec<Word>, usize) {
    const NEAR: f64 = 0.35; const FEW: usize = 12;
    let near = |w: &Word| spans.iter().any(|(a, b)| w.end - offset > a - NEAR && w.t - offset < b + NEAR);
    let lost = words.iter().filter(|w| !near(w)).count();
    if lost == 0 || (lost * 10 > words.len() * 4 && words.len() > FEW) { return (words, 0); }
    (words.into_iter().filter(near).collect(), lost)
}

/// Les modèles `ggml-*.bin` trouvés dans `folder`, du préféré au moins précis.
pub fn models_in(folder: &Path) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = std::fs::read_dir(folder).into_iter().flatten().flatten().map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e == "bin") && p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("ggml-"))).collect();
    let rank = |p: &PathBuf| MODEL_ORDER.iter().position(|m| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.contains(m))).unwrap_or(MODEL_ORDER.len());
    found.sort_by_key(|p| (rank(p), p.clone()));
    found
}

/// Le modèle à utiliser : le pack du Studio (`packs/whisper`) d'abord, puis le dossier `whisper/` livré avec l'app.
pub fn find_model(root: &str, dirs: &[Option<PathBuf>]) -> Option<PathBuf> {
    let mut folders = vec![Path::new(root).join(PACK_DIR)];
    folders.extend(dirs.iter().flatten().map(|d| d.join("whisper")));
    folders.iter().find_map(|f| models_in(f).into_iter().next())
}

/// Dit ce qu'il manque pour transcrire sur cet ordinateur, ou rien si tout est là. Sert à l'écran d'installation.
pub fn readiness(root: &str) -> Result<String, String> {
    let dirs = exe_dirs();
    let program = find_whisper(&dirs).ok_or("whisper.cpp (whisper-cli) n'est pas livré avec cette installation : la transcription locale est indisponible, l'IA peut transcrire à la place (audio_inspect).")?;
    let model = find_model(root, &dirs).ok_or_else(|| format!("Aucun modèle de voix (ggml-*.bin) : déposes-en un dans {PACK_DIR} du dossier du Studio."))?;
    Ok(format!("{} avec le modèle {}", program.file_name().and_then(|n| n.to_str()).unwrap_or("whisper-cli"), model.file_name().and_then(|n| n.to_str()).unwrap_or("?")))
}

fn clean_language(language: Option<&str>) -> Result<String, String> {
    let l = language.map(str::trim).filter(|l| !l.is_empty()).unwrap_or(DEFAULT_LANGUAGE);
    if l.len() > MAX_LANGUAGE_LEN || !l.chars().all(|c| c.is_ascii_lowercase()) { return Err(format!("Langue refusée : « {l} » (code de deux lettres, par exemple fr ou en).")); }
    Ok(l.to_string())
}

/// Extrait la parole en WAV 16 kHz mono, seule forme que whisper lit.
fn extract_wav(source: &Path, target: &Path, from: f64, duration: Option<f64>) -> Result<(), String> {
    let mut run = cmd("ffmpeg");
    run.args(["-hide_banner", "-loglevel", "error", "-y", "-ss", &format!("{from:.3}")]);
    if let Some(d) = duration { run.args(["-t", &format!("{d:.3}")]); }
    run.arg("-i").arg(source).args(["-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le"]).arg(target);
    let done = run.output().map_err(|_| "ffmpeg est introuvable.".to_string())?;
    if !done.status.success() { return Err(format!("Le son n'a pas pu être extrait : {}", String::from_utf8_lossy(&done.stderr).lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("raison inconnue"))); }
    Ok(())
}

/// Lance le programme whisper donné sur un WAV et lit les mots. Séparé de `studio_transcribe` pour pouvoir l'essayer avec un faux programme.
pub fn run_whisper(program: &Path, model: &Path, wav: &Path, language: &str, offset_seconds: f64) -> Result<(Vec<Word>, String), String> {
    let base = wav.with_extension("");
    let listen = |align: Option<&str>| {
        let mut run = cmd(&program.to_string_lossy());
        run.arg("-m").arg(model).arg("-f").arg(wav).args(["-l", language, "-ml", "1", "-sow", "-np"]);
        match align { Some(a) => run.args(["-ojf", "-nfa", "-dtw", a]), None => run.arg("-oj") };
        run.arg("-of").arg(&base).output().map_err(|e| format!("whisper n'a pas démarré : {e}"))
    };
    let mut done = listen(aligner(model))?;
    // Un programme plus ancien ne connaît pas l'alignement : on écoute alors sans lui.
    if !done.status.success() && aligner(model).is_some() { done = listen(None)?; }
    if !done.status.success() { return Err(format!("whisper a échoué (code {:?}) : {}", done.status.code(), String::from_utf8_lossy(&done.stderr).lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("raison inconnue"))); }
    let json = std::fs::read(base.with_extension("json")).map_err(|_| "whisper n'a rien écrit.".to_string())?;
    let json = String::from_utf8_lossy(&json);
    let heard = serde_json::from_str::<serde_json::Value>(&json).ok().and_then(|v| v["result"]["language"].as_str().map(str::to_string)).filter(|l| !l.is_empty()).unwrap_or_else(|| language.to_string());
    Ok((parse_words(&json, offset_seconds)?, heard))
}

/// Un nom à part pour chaque écoute (deux transcriptions ne se marchent pas dessus), sans accent ni second point : whisper ajoute `.json` au nom entier.
fn work_name() -> String {
    static TURN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    format!("{}-{}.wav", std::process::id(), TURN.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
}

/// Transcrit un fichier du Studio (ou un extrait `from`–`to`) : mots horodatés, prêts pour `video_captions`.
#[tauri::command(async)]
pub fn studio_transcribe(root: String, rel: String, from: Option<f64>, to: Option<f64>, language: Option<String>) -> Result<Transcript, String> {
    let started = std::time::Instant::now();
    let language = clean_language(language.as_deref())?;
    let source = safe_join(&root, &rel)?;
    let dirs = exe_dirs();
    let program = find_whisper(&dirs).ok_or("La transcription locale n'est pas installée (whisper-cli absent). Lance « Installer le Studio » ou demande à l'IA de transcrire (audio_inspect).")?;
    let model = find_model(&root, &dirs).ok_or_else(|| format!("Aucun modèle de voix : dépose un fichier ggml-*.bin dans {PACK_DIR} du dossier du Studio."))?;
    let start = from.filter(|t| t.is_finite() && *t >= 0.0).unwrap_or(0.0);
    let duration = to.filter(|t| t.is_finite() && *t > start).map(|t| t - start);
    let folder = Path::new(&root).join("rendus").join("transcription");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let wav = folder.join(work_name());
    let outcome = extract_wav(&source, &wav, start, duration).and_then(|()| run_whisper(&program, &model, &wav, &language, start)).map(|(words, language)| {
        let spans = find_detector(&dirs).and_then(|(p, m)| speech_spans(&p, &m, &wav));
        let (words, skipped) = match spans { Some(s) => keep_spoken(words, &s, start), None => (words, 0) };
        (words, language, skipped)
    });
    let _ = std::fs::remove_file(&wav);
    let _ = std::fs::remove_file(wav.with_extension("json"));
    let (words, language, skipped) = outcome?;
    if words.is_empty() { return Err("Aucune parole reconnue dans ce passage (silence, musique seule, ou mauvaise langue).".into()); }
    Ok(Transcript { words, language, model: model.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string(), seconds: started.elapsed().as_secs_f64(), skipped })
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"{"transcription":[
        {"offsets":{"from":0,"to":400},"text":" [_BEG_]"},
        {"offsets":{"from":420,"to":800},"text":" Bonjour"},
        {"offsets":{"from":800,"to":850},"text":","},
        {"offsets":{"from":900,"to":1200},"text":" c'"},
        {"offsets":{"from":1200,"to":1500},"text":"est"},
        {"offsets":{"from":1500,"to":2000},"text":" [BLANK_AUDIO]"},
        {"offsets":{"from":2100,"to":2600},"text":" moi"}]}"#;

    #[test]
    fn lit_les_mots_recolle_la_ponctuation_et_saute_les_reperes() {
        let words = parse_words(SAMPLE, 0.0).unwrap();
        let spoken: Vec<&str> = words.iter().map(|w| w.w.as_str()).collect();
        assert_eq!(spoken, ["Bonjour,", "c'est", "moi"]);
        assert_eq!((words[0].t, words[0].end), (0.42, 0.85));
        assert_eq!((words[2].t, words[2].end), (2.1, 2.6));
    }

    #[test]
    fn deux_ecoutes_du_meme_fichier_ont_chacune_leur_brouillon() {
        let (a, b) = (work_name(), work_name());
        assert_ne!(a, b);
        assert!(a.is_ascii() && a.matches('.').count() == 1, "{a}");
    }

    #[test]
    fn un_mot_reste_ou_il_est_dit_et_la_ponctuation_le_suit() {
        let json = r#"{"transcription":[
            {"offsets":{"from":3880,"to":5800},"text":" atelier","tokens":[{"text":" at","t_dtw":290},{"text":"elier","t_dtw":322}]},
            {"offsets":{"from":5800,"to":5900},"text":" !","tokens":[{"text":" !","t_dtw":406},{"text":"[_TT_50]","t_dtw":-1}]},
            {"offsets":{"from":5900,"to":6050},"text":" Je","tokens":[{"text":" Je","t_dtw":686}]},
            {"offsets":{"from":6050,"to":7170},"text":" dors","tokens":[{"text":" dors","t_dtw":726}]}]}"#;
        let words = parse_words(json, 0.0).unwrap();
        let seen: Vec<_> = words.iter().map(|w| (w.w.as_str(), w.t, w.end)).collect();
        assert_eq!(seen, [("atelier\u{a0}!", 2.7, 3.32), ("Je", 6.66, 6.96), ("dors", 7.06, 7.36)]);
        assert_eq!(aligner(Path::new("x/ggml-small-q5_1.bin")), Some("small"));
        assert_eq!(aligner(Path::new("ggml-large-v3-turbo-q5_0.bin")), Some("large.v3.turbo"));
        assert_eq!(aligner(Path::new("ggml-maison.bin")), None);
    }

    #[test]
    fn un_mot_invente_dans_un_silence_est_retire_pas_un_chant() {
        let out = "\nDetected 2 speech segments:\nSpeech segment 0: start = 432.00, end = 627.00\nSpeech segment 1: start = 727.00, end = 845.00\n"; let spans = parse_spans(out).unwrap(); assert_eq!(spans, [(4.32, 6.27), (7.27, 8.45)]);
        assert_eq!(parse_spans("\nDetected 0 speech segments:\n"), Some(vec![])); assert_eq!(parse_spans("usage: ..."), None);
        let w = |t: f64| Word { w: "x".into(), t, end: t + 0.3 };
        let (kept, lost) = keep_spoken(vec![w(1.0), w(4.4), w(5.0), w(7.3)], &spans, 0.0); assert_eq!((kept.len(), lost), (3, 1));
        assert_eq!(keep_spoken(vec![w(11.0), w(14.4)], &spans, 10.0).1, 1, "l'extrait commence à 10 s");
        assert_eq!(keep_spoken(vec![w(1.0), w(2.0)], &[], 0.0), (vec![], 2), "rien de parlé : la phrase inventée part");
        assert_eq!(keep_spoken((0..30).map(|i| w(20.0 + i as f64)).collect(), &spans, 0.0).1, 0, "voix non reconnue par le détecteur : tout reste");
    }

    /// Le vrai détecteur, s'il est là : VAULTIMATE_BIN_DIR et VOIX_ESSAI (un WAV 16 kHz avec 4 s de silence au début).
    #[test]
    #[ignore]
    fn le_vrai_detecteur_entend_la_voix() {
        let (p, m) = find_detector(&exe_dirs()).expect("détecteur"); let s = speech_spans(&p, &m, Path::new(&std::env::var("VOIX_ESSAI").unwrap())).unwrap();
        assert!(!s.is_empty() && s[0].0 > 3.8, "{s:?}");
    }

    #[test]
    fn decale_les_instants_d_un_extrait() {
        assert_eq!(parse_words(SAMPLE, 10.0).unwrap()[0].t, 10.42);
    }

    #[test]
    fn refuse_une_sortie_inutilisable() {
        assert!(parse_words("pas du json", 0.0).is_err());
        assert!(parse_words("{}", 0.0).unwrap_err().contains("sans transcription"));
    }

    #[test]
    fn prefere_le_modele_le_plus_precis() {
        let d = std::env::temp_dir().join(format!("vh-whisper-models-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        for n in ["ggml-tiny.bin", "ggml-small-q5_1.bin", "ggml-base.bin", "autre.bin", "ggml-note.txt"] { std::fs::write(d.join(n), b"x").unwrap(); }
        let names: Vec<String> = models_in(&d).iter().map(|p| p.file_name().unwrap().to_string_lossy().to_string()).collect();
        assert_eq!(names, ["ggml-small-q5_1.bin", "ggml-base.bin", "ggml-tiny.bin"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn dit_ce_qui_manque() {
        let root = std::env::temp_dir().join(format!("vh-whisper-none-{}", std::process::id()));
        assert!(find_model(&root.to_string_lossy(), &[]).is_none());
        assert!(find_whisper(&[Some(root)]).is_none());
    }

    #[test]
    fn la_langue_est_un_code_court() {
        assert_eq!(clean_language(None).unwrap(), "auto");
        assert_eq!(clean_language(Some(" en ")).unwrap(), "en");
        assert!(clean_language(Some("fr; rm -rf")).is_err());
        assert!(clean_language(Some("FR")).is_err());
    }

    /// Faux programme whisper (script Windows) : vérifie la chaîne complète sans le vrai modèle, avec un vrai fichier son extrait par ffmpeg.
    #[cfg(windows)]
    #[test]
    fn la_chaine_complete_marche_avec_un_faux_whisper() {
        let d = std::env::temp_dir().join(format!("vh-whisper-fake-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("canned.json"), SAMPLE).unwrap();
        // le faux programme cherche l'argument `-of` et écrit le JSON canné à l'endroit demandé
        std::fs::write(d.join("faux.cmd"), "@echo off\r\nset ici=%~dp0\r\n:suite\r\nif \"%~1\"==\"-of\" goto fin\r\nshift\r\ngoto suite\r\n:fin\r\ncopy /y \"%ici%canned.json\" \"%~2.json\" >nul\r\nexit /b 0\r\n").unwrap();
        let wav = d.join("essai.wav");
        extract_wav_for_test(&wav);
        let outcome = run_whisper(&d.join("faux.cmd"), &d.join("ggml-tiny.bin"), &wav, "fr", 0.0);
        let listing: Vec<_> = std::fs::read_dir(&d).unwrap().flatten().map(|e| e.file_name()).collect();
        let (words, language) = outcome.unwrap_or_else(|e| panic!("{e} ; contenu : {listing:?}"));
        assert_eq!(language, "fr", "sans langue reconnue, celle demandée");
        assert_eq!(words.len(), 3);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(windows)]
    fn extract_wav_for_test(wav: &Path) {
        let done = cmd("ffmpeg").args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=duration=1", "-ac", "1", "-ar", "16000"]).arg(wav).output().unwrap();
        assert!(done.status.success());
    }
}
