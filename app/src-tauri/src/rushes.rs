//! Dépôt des rushes : contrôle chaque fichier avec ffprobe avant de le copier dans le Studio, dit clairement ce qui ne va pas,
//! prévient des particularités des vidéos de téléphone (rotation, cadence variable), fait une miniature et signale quand un proxy léger est conseillé.
//! Les gros fichiers arrivent par morceaux (glisser-déposer) ou par chemin (bouton d'import) : rien n'est jamais chargé en entier en mémoire.
use crate::studio::{cmd, parse_probe, percent_decode, safe_join, video_encoder, Probe};
use crate::studiofs::{import_one, init, is_media};
use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};

/// Au-delà, une vidéo est « longue » : l'aperçu gagne à passer par un proxy léger.
const LONG_SECONDS: f64 = 600.0;
const LONG_SIDE_PIXELS: u32 = 1920;
const ULTRA_SIDE_PIXELS: u32 = 3840;
const VERY_HIGH_FPS: f64 = 61.0;
/// Écart entre cadence moyenne et cadence de base au-delà duquel les images sont à cadence variable (fréquent sur les téléphones).
const VARIABLE_RATE_GAP: f64 = 0.05;
const PROXY_SIDE: u32 = 540;
const PROXY_FPS: u32 = 30;
const DEPOT: &str = "rendus/depot";
const THUMBS: &str = "rendus/miniatures";
const PROXIES: &str = "rendus/proxies";

#[derive(Serialize, Debug, PartialEq, Default)]
pub struct Assessment {
    pub kind: &'static str,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub rotation: i32,
    pub variable_fps: bool,
    pub vcodec: String,
    pub warnings: Vec<String>,
    pub long: bool,
}

#[derive(Serialize, Debug, Default)]
pub struct RushReport {
    pub name: String,
    pub rel: Option<String>,
    pub assessment: Option<Assessment>,
    pub size: u64,
    pub thumbnail: Option<String>,
    pub error: Option<String>,
}

fn frame_rate(text: &str) -> f64 {
    let mut parts = text.split('/');
    let numerator: f64 = parts.next().and_then(|x| x.parse().ok()).unwrap_or(0.0);
    let denominator: f64 = parts.next().and_then(|x| x.parse().ok()).unwrap_or(1.0);
    if denominator > 0.0 { numerator / denominator } else { 0.0 }
}

fn is_variable_rate(video: &serde_json::Value) -> bool {
    let average = frame_rate(video["avg_frame_rate"].as_str().unwrap_or("0/1"));
    let base = frame_rate(video["r_frame_rate"].as_str().unwrap_or("0/1"));
    average > 0.0 && base > 0.0 && ((base - average).abs() / base) > VARIABLE_RATE_GAP
}

fn is_still_image(format_name: &str) -> bool { format_name.contains("image2") || format_name.contains("_pipe") }

/// Ce que la sortie JSON de ffprobe dit d'un fichier : un constat avec ses avertissements, ou la raison claire pour laquelle il est refusé.
pub fn assess(json: &str) -> Result<Assessment, String> {
    let value: serde_json::Value = serde_json::from_str(json).map_err(|_| "ffprobe a répondu quelque chose d'illisible.".to_string())?;
    let streams = value["streams"].as_array().cloned().unwrap_or_default();
    let video = streams.iter().find(|s| s["codec_type"] == "video");
    let has_audio = streams.iter().any(|s| s["codec_type"] == "audio");
    if video.is_none() && !has_audio { return Err("Ce fichier ne contient ni image ni son que Vaultimate sache lire (fichier abîmé, ou format non pris en charge).".into()); }
    let probe: Probe = parse_probe(json)?;
    let mut assessment = Assessment { duration: probe.duration, width: probe.width, height: probe.height, fps: probe.fps, rotation: probe.rotation, vcodec: probe.vcodec.clone(), ..Default::default() };
    let Some(video) = video else { assessment.kind = "audio"; return Ok(assessment) };
    if is_still_image(value["format"]["format_name"].as_str().unwrap_or("")) { assessment.kind = "image"; return Ok(assessment); }
    if probe.duration <= 0.0 { return Err("Cette vidéo est vide ou abîmée (durée nulle) : l'enregistrement a peut-être été interrompu. Refaites la copie du fichier depuis le téléphone ou la caméra.".into()); }
    assessment.kind = "video";
    assessment.variable_fps = is_variable_rate(video);
    if probe.rotation != 0 { assessment.warnings.push(format!("Vidéo tournée de {}° (téléphone) : le Studio la remet à l'endroit, taille affichée {}×{}.", probe.rotation, probe.width, probe.height)); }
    if assessment.variable_fps { assessment.warnings.push("Images à cadence variable (typique d'un téléphone) : le Studio les rend à cadence constante, sans effet sur l'export.".into()); }
    if !has_audio { assessment.warnings.push("Aucune piste son dans cette vidéo.".into()); }
    if probe.fps >= VERY_HIGH_FPS { assessment.warnings.push(format!("Cadence très élevée ({:.0} i/s) : ramenée à 30 i/s à l'export.", probe.fps)); }
    if probe.width.max(probe.height) > ULTRA_SIDE_PIXELS { assessment.warnings.push("Plus grande que la 4K : l'aperçu sera lent, un proxy est conseillé.".into()); }
    assessment.long = probe.duration > LONG_SECONDS || probe.width.max(probe.height) > LONG_SIDE_PIXELS;
    Ok(assessment)
}

fn probe_file(path: &Path) -> Result<Assessment, String> {
    let out = cmd("ffprobe").args(["-v", "error", "-print_format", "json", "-show_format", "-show_streams"]).arg(path).output()
        .map_err(|_| "ffprobe est introuvable : lance « Installer le Studio » ou réinstalle Vaultimate.".to_string())?;
    if !out.status.success() {
        let reason = String::from_utf8_lossy(&out.stderr).lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("raison inconnue").to_string();
        return Err(format!("Fichier illisible ({reason}). Il est peut-être incomplet ou protégé."));
    }
    assess(&String::from_utf8_lossy(&out.stdout))
}

/// Nom de fichier sûr : jamais de dossier, de séparateur ni de point initial.
pub fn safe_name(name: &str) -> Result<String, String> {
    let last = name.replace('\\', "/").rsplit('/').next().unwrap_or("").replace(':', "-");
    if last.is_empty() || last.starts_with('.') { return Err(format!("Nom de fichier refusé : {name}")); }
    Ok(last)
}

fn thumbnail_rel(rel: &str) -> String { format!("{THUMBS}/{}.jpg", rel.replace('/', "-")) }

/// Une image au dixième de la vidéo, en petit : de quoi reconnaître un rush dans une longue liste.
fn make_thumbnail(root: &str, rel: &str, duration: f64) -> Option<String> {
    let source = safe_join(root, rel).ok()?;
    let target_rel = thumbnail_rel(rel);
    let target = Path::new(root).join(&target_rel);
    std::fs::create_dir_all(target.parent()?).ok()?;
    let at = format!("{:.2}", duration * 0.1);
    let done = cmd("ffmpeg").args(["-hide_banner", "-loglevel", "error", "-y", "-ss", &at, "-i"]).arg(&source)
        .args(["-frames:v", "1", "-vf", "scale=320:320:force_original_aspect_ratio=decrease"]).arg(&target).output().ok()?;
    (done.status.success() && target.is_file()).then_some(target_rel)
}

/// Contrôle puis copie (ou déplace, pour un fichier arrivé par morceaux) un rush dans le Studio. Une erreur est dite dans le constat, jamais levée : un lot continue.
pub fn import_report(root: &str, from: &Path, remove_source: bool) -> RushReport {
    let name = from.file_name().and_then(|n| n.to_str()).unwrap_or("fichier").to_string();
    let mut report = RushReport { name: name.clone(), size: std::fs::metadata(from).map(|m| m.len()).unwrap_or(0), ..Default::default() };
    let outcome = (|| -> Result<(String, Assessment), String> {
        if !from.is_file() { return Err("Ce n'est pas un fichier (dossier ou chemin introuvable).".into()); }
        if !is_media(&name) { return Err(format!("Type de fichier non pris en charge ({name}). Formats : mp4, mov, mkv, webm, avi, m4v, mp3, wav, flac, png, jpg, modèles 3D.")); }
        let is_model = matches!(name.rsplit('.').next().map(str::to_ascii_lowercase).as_deref(), Some("glb" | "gltf" | "obj" | "stl" | "fbx"));
        let assessment = if is_model { Assessment { kind: "modele", ..Default::default() } } else { probe_file(from)? };
        let rel = import_one(root, from).map_err(|e| format!("Copie impossible : {e}"))?;
        Ok((rel, assessment))
    })();
    match outcome {
        Ok((rel, assessment)) => {
            if assessment.kind == "video" { report.thumbnail = make_thumbnail(root, &rel, assessment.duration); }
            report.rel = Some(rel);
            report.assessment = Some(assessment);
        }
        Err(message) => report.error = Some(message),
    }
    if remove_source { let _ = std::fs::remove_file(from); }
    report
}

/// Fichiers choisis par chemin (bouton d'import).
#[tauri::command(async)]
pub fn studio_import_paths(root: String, paths: Vec<String>) -> Result<Vec<RushReport>, String> {
    init(&root)?;
    Ok(paths.iter().map(|p| import_report(&root, Path::new(p), false)).collect())
}

/// Bouton d'import : la fenêtre de choix de fichiers de Windows, plusieurs fichiers possibles.
#[tauri::command(async)]
pub async fn studio_import(app: tauri::AppHandle, root: String) -> Result<Vec<RushReport>, String> {
    use tauri_plugin_dialog::DialogExt;
    let Some(picked) = app.dialog().file().add_filter("Médias", crate::studiofs::MEDIA).blocking_pick_files() else { return Ok(vec![]) };
    init(&root)?;
    picked.into_iter().map(|p| p.into_path().map_err(|e| e.to_string())).collect::<Result<Vec<PathBuf>, _>>()
        .map(|paths| paths.iter().map(|p| import_report(&root, p, false)).collect())
}

fn depot_file(root: &str, name: &str) -> Result<PathBuf, String> { Ok(Path::new(root).join(DEPOT).join(safe_name(name)?)) }

/// Un morceau d'un fichier glissé dans la fenêtre : le corps est le morceau, les en-têtes donnent le dossier, le nom et la position.
/// Le morceau doit s'ajouter exactement à la fin de ce qui est déjà reçu ; rend la taille reçue.
#[tauri::command(async)]
pub fn studio_rush_chunk(request: tauri::ipc::Request<'_>) -> Result<u64, String> {
    let head = |k: &str| -> Result<String, String> { request.headers().get(k).and_then(|v| v.to_str().ok()).map(percent_decode).ok_or_else(|| format!("en-tête {k} manquant")) };
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("corps de fichier attendu".into()) };
    let root = head("x-root")?;
    let offset: u64 = head("x-offset")?.parse().map_err(|_| "position illisible".to_string())?;
    append_chunk(&root, &head("x-name")?, offset, bytes)
}

pub fn append_chunk(root: &str, name: &str, offset: u64, bytes: &[u8]) -> Result<u64, String> {
    let file = depot_file(root, name)?;
    if offset == 0 { std::fs::create_dir_all(file.parent().ok_or("dossier refusé")?).map_err(|e| e.to_string())?; }
    let received = std::fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
    if offset != received && offset != 0 { return Err(format!("Morceau hors de l'ordre : reçu {received} octets, le morceau commence à {offset}. Recommence le dépôt.")); }
    let mut handle = if offset == 0 { std::fs::File::create(&file) } else { std::fs::OpenOptions::new().append(true).open(&file) }
        .map_err(|e| format!("Écriture impossible : {e}"))?;
    handle.write_all(bytes).map_err(|e| format!("Écriture impossible (disque plein ?) : {e}"))?;
    Ok(offset + bytes.len() as u64)
}

/// Tous les morceaux sont arrivés : contrôle et rangement dans `rush/` ou `sons/`.
#[tauri::command(async)]
pub fn studio_rush_finish(root: String, name: String) -> Result<RushReport, String> {
    init(&root)?;
    let file = depot_file(&root, &name)?;
    if !file.is_file() { return Err("Aucun morceau reçu pour ce fichier.".into()); }
    Ok(import_report(&root, &file, true))
}

/// Constat en texte d'un rush déjà dans le Studio (pour l'outil `rush_check`) : type, durée, taille affichée, avertissements, miniature et proxy existants.
#[tauri::command(async)]
pub fn studio_rush_check(root: String, rel: String) -> Result<String, String> {
    let source = safe_join(&root, &rel)?;
    let a = probe_file(&source)?;
    let exists = |r: String| Path::new(&root).join(&r).is_file().then_some(r);
    let mut lines = vec![format!("{rel} : {} · {:.1} s · {}×{} · {:.0} i/s · {}", a.kind, a.duration, a.width, a.height, a.fps, a.vcodec)];
    lines.extend(a.warnings.iter().map(|w| format!("- {w}")));
    if a.long { lines.push("Longue ou grande vidéo : un proxy léger est conseillé (rush_proxy).".into()); }
    if let Some(t) = exists(thumbnail_rel(&rel)) { lines.push(format!("Miniature : {t}")); }
    if let Some(x) = exists(format!("{PROXIES}/{}.mp4", rel.replace('/', "-"))) { lines.push(format!("Proxy : {x}")); }
    Ok(lines.join("\n"))
}

/// Proxy léger (540 px, 30 i/s, H.264) d'un rush, dans `rendus/proxies/` : pour les longues vidéos ou les très grandes images.
#[tauri::command(async)]
pub fn studio_proxy(root: String, rel: String) -> Result<String, String> {
    let source = safe_join(&root, &rel)?;
    let target_rel = format!("{PROXIES}/{}.mp4", rel.replace('/', "-"));
    let target = Path::new(&root).join(&target_rel);
    if target.is_file() { return Ok(target_rel); }
    std::fs::create_dir_all(target.parent().ok_or("dossier refusé")?).map_err(|e| e.to_string())?;
    let encoder = video_encoder(28, PROXY_SIDE, PROXY_SIDE)?;
    let filter = format!("scale={PROXY_SIDE}:{PROXY_SIDE}:force_original_aspect_ratio=decrease:force_divisible_by=2:out_range=tv,fps={PROXY_FPS},format=yuv420p");
    let partial = target.with_extension("partiel.mp4");
    let mut run = cmd("ffmpeg");
    run.args(["-hide_banner", "-loglevel", "error", "-y", "-i"]).arg(&source).args(["-vf", &filter, "-c:v"]).args(&encoder.args)
        .args(["-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart"]).arg(&partial);
    let done = run.output().map_err(|_| "ffmpeg est introuvable.".to_string())?;
    if !done.status.success() {
        let _ = std::fs::remove_file(&partial);
        return Err(format!("Le proxy n'a pas pu être fait : {}", String::from_utf8_lossy(&done.stderr).lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("raison inconnue")));
    }
    std::fs::rename(&partial, &target).map_err(|e| e.to_string())?;
    Ok(target_rel)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PHONE: &str = r#"{"format":{"format_name":"mov,mp4","duration":"42.0"},"streams":[{"codec_type":"video","codec_name":"hevc","width":1920,"height":1080,"avg_frame_rate":"24000/1001","r_frame_rate":"30/1","side_data_list":[{"rotation":-90}]},{"codec_type":"audio"}]}"#;

    #[test]
    fn un_telephone_donne_rotation_et_cadence_variable() {
        let a = assess(PHONE).unwrap();
        assert_eq!((a.kind, a.width, a.height, a.rotation, a.variable_fps), ("video", 1080, 1920, 270, true));
        assert_eq!(a.warnings.len(), 2);
        assert!(a.warnings[0].contains("remet à l'endroit"));
        assert!(!a.long);
    }

    #[test]
    fn une_longue_video_conseille_un_proxy() {
        let long = r#"{"format":{"format_name":"mov,mp4","duration":"3600"},"streams":[{"codec_type":"video","width":1080,"height":1920,"avg_frame_rate":"30/1","r_frame_rate":"30/1"},{"codec_type":"audio"}]}"#;
        let a = assess(long).unwrap();
        assert!(a.long && a.warnings.is_empty());
    }

    #[test]
    fn refuse_avec_une_raison_claire() {
        assert!(assess(r#"{"format":{},"streams":[]}"#).unwrap_err().contains("ni image ni son"));
        let vide = r#"{"format":{"format_name":"mov,mp4","duration":"0.0"},"streams":[{"codec_type":"video","width":10,"height":10}]}"#;
        assert!(assess(vide).unwrap_err().contains("vide ou abîmée"));
        assert!(assess("pas du json").unwrap_err().contains("illisible"));
    }

    #[test]
    fn reconnait_images_et_sons() {
        let image = r#"{"format":{"format_name":"png_pipe"},"streams":[{"codec_type":"video","width":100,"height":50}]}"#;
        assert_eq!(assess(image).unwrap().kind, "image");
        let son = r#"{"format":{"format_name":"wav","duration":"3.0"},"streams":[{"codec_type":"audio"}]}"#;
        assert_eq!(assess(son).unwrap().kind, "audio");
    }

    #[test]
    fn nom_sur_sans_dossier_ni_point_initial() {
        assert_eq!(safe_name("C:\\Users\\moi\\IMG_0001.MOV").unwrap(), "IMG_0001.MOV");
        assert_eq!(safe_name("../../secret.mp4").unwrap(), "secret.mp4");
        assert!(safe_name(".cache").is_err());
        assert!(safe_name("dossier/").is_err());
    }

    fn temp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("vh-rushes-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn make_clip(path: &Path, extra: &[&str]) {
        let done = cmd("ffmpeg").args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=25:duration=2", "-f", "lavfi", "-i", "sine=duration=2"]).args(extra)
            .args(["-c:v", "mpeg4", "-c:a", "aac", "-shortest"]).arg(path).output().unwrap();
        assert!(done.status.success(), "{}", String::from_utf8_lossy(&done.stderr));
    }

    #[test]
    fn importe_un_vrai_fichier_avec_miniature_puis_refuse_un_faux() {
        let d = temp("import");
        let root = d.join("studio");
        let root_text = root.to_string_lossy().to_string();
        let clip = d.join("rush.mp4");
        make_clip(&clip, &["-metadata:s:v", "rotate=90"]);
        let report = import_report(&root_text, &clip, false);
        assert_eq!(report.error, None);
        assert_eq!(report.rel.as_deref(), Some("rush/rush.mp4"));
        assert_eq!(report.assessment.as_ref().map(|a| a.kind), Some("video"));
        let thumb = report.thumbnail.expect("miniature");
        assert!(root.join(thumb).is_file());
        let fake = d.join("faux.mp4");
        std::fs::write(&fake, b"ceci n'est pas une video").unwrap();
        let refused = import_report(&root_text, &fake, false);
        assert!(refused.rel.is_none() && refused.error.as_deref().is_some_and(|e| e.contains("illisible")), "{:?}", refused.error);
        assert!(!root.join("rush/faux.mp4").exists(), "un fichier refusé n'est pas copié");
        let text = d.join("notes.txt");
        std::fs::write(&text, b"x").unwrap();
        assert!(import_report(&root_text, &text, false).error.is_some_and(|e| e.contains("non pris en charge")));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn un_gros_fichier_arrive_par_morceaux_dans_l_ordre() {
        let d = temp("chunks");
        let root = d.join("studio");
        let root_text = root.to_string_lossy().to_string();
        let clip = d.join("source.mp4");
        make_clip(&clip, &[]);
        let bytes = std::fs::read(&clip).unwrap();
        let (a, b) = bytes.split_at(bytes.len() / 2);
        assert_eq!(append_chunk(&root_text, "glisse.mp4", 0, a).unwrap(), a.len() as u64);
        assert!(append_chunk(&root_text, "glisse.mp4", 5, b).unwrap_err().contains("hors de l'ordre"));
        assert_eq!(append_chunk(&root_text, "glisse.mp4", a.len() as u64, b).unwrap(), bytes.len() as u64);
        let report = studio_rush_finish(root_text.clone(), "glisse.mp4".into()).unwrap();
        assert_eq!(report.rel.as_deref(), Some("rush/glisse.mp4"));
        assert_eq!(std::fs::read(root.join("rush/glisse.mp4")).unwrap(), bytes);
        assert!(!root.join(DEPOT).join("glisse.mp4").exists(), "le dépôt temporaire est vidé");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn le_proxy_est_leger_et_reutilise() {
        let d = temp("proxy");
        let root = d.join("studio");
        let root_text = root.to_string_lossy().to_string();
        let clip = d.join("grand.mp4");
        make_clip(&clip, &[]);
        let rel = import_report(&root_text, &clip, false).rel.unwrap();
        let proxy = studio_proxy(root_text.clone(), rel.clone()).unwrap();
        let a = probe_file(&root.join(&proxy)).unwrap();
        assert_eq!(a.vcodec, "h264");
        assert_eq!(studio_proxy(root_text, rel).unwrap(), proxy, "second appel : même fichier");
        let _ = std::fs::remove_dir_all(&d);
    }
}
