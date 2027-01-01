//! Studio : sonde des médias et rendu vidéo avec ffmpeg. Aucun shell : des arguments, des chemins bornés au dossier du studio,
//! jamais d'écrasement (le rendu va dans `rendu/`, avec un nom libre).
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const EXT: &[&str] = &["mp4", "mov", "mkv", "webm", "avi", "m4v", "mp3", "wav", "flac", "m4a", "aac", "ogg", "png", "jpg", "jpeg", "webp"];

/// « ffmpeg version 6.1.1-3ubuntu5 » → 6. Une version sans numéro (compilée depuis les sources) est récente : None.
fn ffmpeg_major(first_line: &str) -> Option<u32> {
    first_line.strip_prefix("ffmpeg version ")?.trim_start_matches('n').split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()
}
/// Lire un graphe depuis un fichier s'écrit `-/filter_complex` depuis ffmpeg 7, `-filter_complex_script` avant.
fn graph_by_slash() -> bool {
    static NEW: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *NEW.get_or_init(|| cmd("ffmpeg").arg("-version").output().ok().and_then(|o| ffmpeg_major(&String::from_utf8_lossy(&o.stdout))).map(|v| v >= 7).unwrap_or(true))
}

/// ffmpeg et ffprobe livrés avec l'app (à côté de l'exécutable, comme les programmes annexes de Tauri) passent avant ceux du système.
/// `VAULTIMATE_BIN_DIR` désigne un autre dossier (essais, installations particulières). Sans programme livré, on retombe sur le PATH.
fn bundled_in(dirs: &[Option<PathBuf>], bin: &str) -> Option<PathBuf> {
    if bin != "ffmpeg" && bin != "ffprobe" { return None; }
    let name = if cfg!(windows) { format!("{bin}.exe") } else { bin.to_string() };
    dirs.iter().flatten().map(|d| d.join(&name)).find(|p| p.is_file())
}
fn bundled(bin: &str) -> Option<PathBuf> {
    let mut dirs = vec![std::env::var_os("VAULTIMATE_BIN_DIR").map(PathBuf::from), std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.to_path_buf()))];
    // Une app Mac ouverte depuis le Finder n'a pas Homebrew dans son PATH.
    if cfg!(target_os = "macos") { dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(|d| Some(PathBuf::from(d)))); }
    bundled_in(&dirs, bin)
}
pub(crate) fn cmd(bin: &str) -> Command {
    let mut c = match bundled(bin) { Some(p) => Command::new(p), None => Command::new(bin) };
    c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
    c
}

/// Chemin relatif sûr (séparateur « / », pas de « .. », pas absolu), résolu sous `root`.
pub fn safe_join(root: &str, rel: &str) -> Result<PathBuf, String> {
    let r = rel.replace('\\', "/");
    if r.is_empty() || r.starts_with('/') || r.contains(':') || r.split('/').any(|p| p == ".." || p.is_empty()) { return Err(format!("Chemin refusé : {rel}")); }
    let ext = r.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    if !EXT.contains(&ext.as_str()) { return Err(format!("Type de fichier non pris en charge : {rel}")); }
    let mut p = Path::new(root).join(&r);
    // Ancien schéma : les chemins `Studio/…` étaient relatifs à l'espace ; le dossier du Studio est maintenant la racine.
    if !p.is_file() { if let Some(rest) = r.strip_prefix("Studio/") { let q = Path::new(root).join(rest); if q.is_file() { p = q; } } }
    if !p.is_file() { return Err(format!("Fichier introuvable : {rel}")); }
    // Un lien symbolique ne doit pas mener hors du dossier de travail.
    if let (Ok(real), Ok(base)) = (p.canonicalize(), Path::new(root).canonicalize()) { if !real.starts_with(&base) { return Err(format!("Chemin refusé : {rel}")); } }
    Ok(p)
}

#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Tools { pub ffmpeg: Option<String>, pub ffprobe: bool }
#[tauri::command(async)]
pub fn studio_tools() -> Tools {
    let v = cmd("ffmpeg").arg("-version").output().ok().filter(|o| o.status.success()).and_then(|o| String::from_utf8_lossy(&o.stdout).lines().next().map(|l| l.to_string()));
    Tools { ffmpeg: v, ffprobe: cmd("ffprobe").arg("-version").output().map(|o| o.status.success()).unwrap_or(false) }
}

#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Probe { pub duration: f64, pub width: u32, pub height: u32, pub fps: f64, pub video: bool, pub audio: bool, pub vcodec: String, pub size: u64, pub rotation: i32 }
fn rate(s: &str) -> f64 {
    let mut it = s.split('/'); let a: f64 = it.next().and_then(|x| x.parse().ok()).unwrap_or(0.0); let b: f64 = it.next().and_then(|x| x.parse().ok()).unwrap_or(1.0);
    if b > 0.0 { (a / b * 100.0).round() / 100.0 } else { 0.0 }
}
/// Rotation d'affichage d'un flux vidéo (téléphone tenu à la verticale) : 0, 90, 180 ou 270 degrés, lue dans la matrice d'affichage ou l'étiquette `rotate`.
pub fn stream_rotation(stream: &serde_json::Value) -> i32 {
    let from_matrix = stream["side_data_list"].as_array().into_iter().flatten().find_map(|d| d["rotation"].as_f64());
    let from_tag = stream["tags"]["rotate"].as_str().and_then(|t| t.parse::<f64>().ok());
    from_matrix.or(from_tag).map(|r| (r.round() as i32).rem_euclid(360)).map(|r| ((r + 45) / 90 * 90) % 360).unwrap_or(0)
}
pub fn parse_probe(json: &str) -> Result<Probe, String> {
    let v: serde_json::Value = serde_json::from_str(json).map_err(|_| "Sortie ffprobe illisible".to_string())?;
    let mut p = Probe::default();
    p.duration = v["format"]["duration"].as_str().and_then(|x| x.parse().ok()).unwrap_or(0.0);
    p.size = v["format"]["size"].as_str().and_then(|x| x.parse().ok()).unwrap_or(0);
    for s in v["streams"].as_array().cloned().unwrap_or_default() {
        match s["codec_type"].as_str() {
            Some("video") if !p.video => { p.video = true; p.width = s["width"].as_u64().unwrap_or(0) as u32; p.height = s["height"].as_u64().unwrap_or(0) as u32; p.fps = rate(s["avg_frame_rate"].as_str().unwrap_or("0/1")); p.vcodec = s["codec_name"].as_str().unwrap_or("").to_string(); p.rotation = stream_rotation(&s); if p.rotation == 90 || p.rotation == 270 { std::mem::swap(&mut p.width, &mut p.height); } if p.duration == 0.0 { p.duration = s["duration"].as_str().and_then(|x| x.parse().ok()).unwrap_or(0.0); } }
            Some("audio") => p.audio = true,
            _ => {}
        }
    }
    Ok(p)
}
#[tauri::command(async)]
pub fn studio_probe(root: String, rel: String) -> Result<Probe, String> {
    let f = safe_join(&root, &rel)?;
    let out = cmd("ffprobe").args(["-v", "error", "-print_format", "json", "-show_format", "-show_streams"]).arg(&f).output().map_err(|_| "ffprobe introuvable : installe ffmpeg (il fournit ffprobe) et relance Vaultimate".to_string())?;
    if !out.status.success() { return Err("Fichier non lisible par ffprobe".into()); }
    parse_probe(&String::from_utf8_lossy(&out.stdout))
}

#[derive(serde::Serialize)]
pub struct Analysis { pub probe: Probe, pub log: String, pub look: Option<crate::look::Look>, pub tempo: Option<crate::tempo::Tempo> }
/// Analyse d'un fichier de référence, sans rien écrire : coupes de plan (détection de changement de scène), silences, niveau sonore.
/// Le journal ne garde que les lignes utiles ; `src/reference.ts` les met en chiffres.
#[tauri::command(async)]
pub fn studio_analyse(root: String, rel: String, cut_threshold: Option<f64>) -> Result<Analysis, String> {
    let probe = studio_probe(root.clone(), rel.clone())?;
    if !probe.video { return Err("Ce fichier n'a pas d'image : une référence doit être une vidéo.".into()); }
    let f = safe_join(&root, &rel)?;
    let mut c = cmd("ffmpeg");
    c.args(["-hide_banner", "-nostats", "-loglevel", "info", "-i"]).arg(&f).args(["-map", "0:v:0", "-vf", &format!("select='gt(scene,{})',showinfo", num(cut_threshold.filter(|t| t.is_finite()).unwrap_or(0.3).clamp(0.1, 0.6)))]);
    if probe.audio { c.args(["-map", "0:a:0", "-af", "silencedetect=noise=-40dB:d=0.3,ebur128=peak=true:framelog=quiet"]); }
    c.args(["-f", "null", "-"]);
    let o = c.output().map_err(|_| "ffmpeg introuvable : installe ffmpeg et relance Vaultimate".to_string())?;
    let err = String::from_utf8_lossy(&o.stderr).to_string();
    if !o.status.success() { let tail: String = err.chars().rev().take(500).collect::<Vec<_>>().into_iter().rev().collect(); return Err(format!("ffmpeg a échoué : {}", tail.trim())); }
    let log = err.lines().filter(|x| x.contains("pts_time:") || x.contains("silence_") || x.contains("I:") || x.contains("LRA:") || x.contains("Peak:")).collect::<Vec<_>>().join("\n");
    // couleurs, lumière, mouvement, puis tempo du son : si l'un échoue, la fiche garde le reste
    let look = crate::look::look_file(&f);
    let tempo = if probe.audio { crate::tempo::tempo_file(&f) } else { None };
    Ok(Analysis { probe, log, look, tempo })
}

fn one() -> f64 { 1.0 }
#[derive(Deserialize, Debug)]
pub struct Clip { #[serde(default)] pub src: String, #[serde(default)] pub color: Option<String>, pub start: f64, pub end: f64, #[serde(default = "one")] pub speed: f64, #[serde(default = "one")] pub volume: f64, #[serde(default)] pub audio: bool, #[serde(default)] pub image: bool,
    /// Mouvement de caméra (étapes), passage depuis le plan précédent (nom de fondu ffmpeg) et sa durée, remplissage du cadre.
    #[serde(default)] pub motion: Vec<Key>, #[serde(default)] pub transition: String, #[serde(default)] pub transition_dur: f64, #[serde(default)] pub cover: bool,
    /// Étalonnage du plan (réglages numériques seulement).
    #[serde(default)] pub grade: Option<Grade>,
    /// Effets sur le rythme (pulse, flash, shake), calés sur `Spec.beat`.
    #[serde(default)] pub fx: Vec<String>,
    /// Intensité des effets sur le rythme : 1 = réglage d'origine, bornée à 0,2–2.
    #[serde(default = "one")] pub fx_amount: f64,
    /// Recadrage de la source en parts (x, y, l, h de 0 à 1).
    #[serde(default)] pub crop: Option<[f64; 4]>,
    /// Nettoyage de la voix du plan (0 à 1) : coupe-bas, réduction du souffle (`afftdn`), compression douce.
    #[serde(default)] pub clean: f64,
    /// Table de couleurs `.cube` (chemin du dossier du Studio) ; le rendu la copie à côté du graphe sous un nom sûr avant de la donner à ffmpeg.
    #[serde(default)] pub lut: Option<String>,
    /// Intensité de la table de couleurs : 1 = pleine force, 0 = image d'origine.
    #[serde(default = "one")] pub lut_mix: f64,
    /// Transition « flou » : rayon (pixels de l'image rendue) et courbe d'accélération (cubic-bezier).
    #[serde(default)] pub transition_radius: f64, #[serde(default)] pub transition_curve: Option<[f64; 4]>,
    /// Fenêtre de verre autour du plan : le plan, réduit, a des coins ronds, un contour et une ombre devant son propre fond flouté.
    #[serde(default)] pub window: Option<Window> }
#[derive(Deserialize, Debug, Clone)]
pub struct Window { pub inset: f64, pub radius: f64, #[serde(default)] pub blur: f64, #[serde(default)] pub border_w: f64, #[serde(default)] pub border_color: String, #[serde(default)] pub shadow_blur: f64, #[serde(default)] pub shadow_y: f64, #[serde(default)] pub shadow_color: String }
#[derive(Deserialize, Debug, Clone, Copy)]
pub struct Beat { pub bpm: f64, #[serde(default)] pub first: f64, #[serde(default = "one")] pub every: f64 }
#[derive(Deserialize, Debug, Clone)]
pub struct Grade { #[serde(default)] pub brightness: f64, #[serde(default = "one")] pub contrast: f64, #[serde(default = "one")] pub saturation: f64, #[serde(default = "one")] pub gamma: f64, #[serde(default)] pub warmth: f64, #[serde(default)] pub vignette: f64, #[serde(default)] pub grain: f64, #[serde(default)] pub sharpen: f64, #[serde(default)] pub stabilize: f64, #[serde(default)] pub mblur: f64, #[serde(default)] pub smooth: f64,
    /// Courbe de tons : points (entrée, sortie) de 0 à 1, croissants en entrée ; 2 à 9 points. Appliquée à tous les canaux.
    #[serde(default)] pub curve: Option<Vec<[f64; 2]>> }
/// Effets calés sur le tempo. `start` = instant du film où commence ce plan. `u` = temps écoulé depuis le dernier temps fort de l'effet ;
/// seuls les noms connus sont retenus, les nombres sont bornés.
pub fn fx_filters(kinds: &[String], b: &Beat, start: f64, w: u32, h: u32, amount: f64) -> String {
    let a = if amount.is_finite() { amount.clamp(0.2, 2.0) } else { 1.0 };
    let every = if [1.0, 2.0, 4.0, 8.0].contains(&b.every) { b.every } else { 1.0 };
    let period = 60.0 / b.bpm.clamp(40.0, 220.0) * every;
    let t0 = (b.first - start).rem_euclid(period);
    let u = format!("mod(t-{}+{},{})", num(t0), num(period), num(period));
    let mut f: Vec<String> = vec![];
    for k in kinds.iter().take(3) {
        match k.as_str() {
            "pulse" => { let k = num6(0.06 * a); f.push(format!("scale=w='trunc(iw*(1+{k}*exp(-6*{u}))/2)*2':h='trunc(ih*(1+{k}*exp(-6*{u}))/2)*2':eval=frame,crop={w}:{h},setsar=1")) }
            "flash" => f.push(format!("eq=brightness='{}*exp(-7*{u})':eval=frame", num6(0.2 * a))),
            "shake" => { let k = num6(0.012 * a); f.push(format!("scale=iw*1.05:ih*1.05,crop={w}:{h}:x='(iw-ow)/2+iw*{k}*exp(-8*{u})*sin(70*t)':y='(ih-oh)/2+ih*{k}*exp(-8*{u})*cos(63*t)'")) }
            _ => {}
        }
    }
    f.join(",")
}
/// Saut d'entrée : un plan pris loin dans une longue source ne décode pas tout ce qui précède (`-ss` avant `-i`, précis à l'image près).
/// Les instants de découpe du graphe sont alors comptés depuis ce point.
pub fn seek_of(c: &Clip) -> f64 { if c.image || c.color.is_some() || c.start < 2.0 { 0.0 } else { (c.start - 1.0).floor() } }
/// Stabilisation de la source (`deshake`, natif : `vidstab` est sous GPL, exclu d'une build LGPL). Posée avant le mouvement de caméra.
pub fn stabilize_filter(g: &Grade) -> String {
    let s = if g.stabilize.is_finite() { g.stabilize.clamp(0.0, 1.0) } else { 0.0 };
    if s <= 0.0 { return String::new(); }
    let r = (8.0 + 40.0 * s).round() as u32;
    format!("deshake=rx={r}:ry={r}:edge=mirror")
}
/// Flou de mouvement : mélange des 2 à 4 dernières images (`tmix`), posé après le mouvement de caméra.
pub fn mblur_filter(g: &Grade) -> String {
    let m = if g.mblur.is_finite() { g.mblur.clamp(0.0, 1.0) } else { 0.0 };
    if m <= 0.0 { return String::new(); }
    format!("tmix=frames={}", 2 + (2.0 * m).round() as u32)
}
/// Ralenti lissé : sur un plan ralenti, les images intermédiaires sont calculées (compensation de mouvement) au lieu de répéter l'image. Lent à rendre.
pub fn smooth_filter(g: &Grade, speed: f64, fps: &str) -> Option<String> {
    if g.smooth.is_finite() && g.smooth > 0.0 && speed < 0.95 { Some(format!("minterpolate=fps={fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1")) } else { None }
}
/// Les points d'une courbe de tons pour ffmpeg (`0/0 0.5/0.6 1/1`) : bornés à 0..1, triés, entrées distinctes ; rien si la courbe est absente, invalide ou droite.
pub fn curve_points(curve: &Option<Vec<[f64; 2]>>) -> Option<String> {
    let pts = curve.as_ref()?;
    if !(2..=9).contains(&pts.len()) || pts.iter().any(|p| !p[0].is_finite() || !p[1].is_finite()) { return None; }
    let mut v: Vec<(f64, f64)> = pts.iter().map(|p| (p[0].clamp(0.0, 1.0), p[1].clamp(0.0, 1.0))).collect();
    v.sort_by(|a, b| a.0.total_cmp(&b.0));
    if v.windows(2).any(|w| w[1].0 - w[0].0 < 0.005) || v.iter().all(|p| (p.0 - p.1).abs() < 0.0005) { return None; }
    Some(v.iter().map(|p| format!("{}/{}", num(p.0), num(p.1))).collect::<Vec<_>>().join(" "))
}
/// Les filtres d'étalonnage : tout est borné ici, rien du texte reçu n'entre dans la commande.
pub fn grade_filter(g: &Grade) -> String {
    let c = |x: f64, lo: f64, hi: f64| if x.is_finite() { x.clamp(lo, hi) } else { 0.0 };
    let (b, ct, sa, ga, w) = (c(g.brightness, -0.4, 0.4), c(g.contrast, 0.5, 1.8), c(g.saturation, 0.0, 2.5), c(g.gamma, 0.6, 1.6), c(g.warmth, -1.0, 1.0));
    let (vg, gr, sh) = (c(g.vignette, 0.0, 1.0), c(g.grain, 0.0, 1.0), c(g.sharpen, 0.0, 1.0));
    let mut f: Vec<String> = vec![];
    if b != 0.0 || ct != 1.0 || sa != 1.0 || ga != 1.0 { f.push(format!("eq=brightness={}:contrast={}:saturation={}:gamma={}", num(b), num(ct), num(sa), num(ga))); }
    if let Some(points) = curve_points(&g.curve) { f.push(format!("curves=all='{points}'")); }
    if w != 0.0 { f.push(format!("colorbalance=rs={}:bs={}:rm={}:bm={}:rh={}:bh={}", num(0.06 * w), num(-0.06 * w), num(0.12 * w), num(-0.12 * w), num(0.06 * w), num(-0.06 * w))); }
    if sh > 0.0 { f.push(format!("unsharp=5:5:{}:5:5:0", num(1.2 * sh))); }
    if vg > 0.0 { f.push(format!("vignette=angle={}:mode=forward", num(std::f64::consts::PI / 2.2 - vg * (std::f64::consts::PI / 2.2 - std::f64::consts::PI / 7.0)))); }
    if gr > 0.0 { f.push(format!("noise=alls={}:allf=t", num(22.0 * gr))); }
    f.join(",")
}
#[derive(Deserialize, Debug, Clone, Copy)]
pub struct Key { pub t: f64, #[serde(default = "one")] pub zoom: f64, #[serde(default)] pub x: f64, #[serde(default)] pub y: f64, #[serde(default)] pub rot: f64, /// Courbe cubic-bezier entre cette étape et la suivante (absente : adoucissement d'origine).
    #[serde(default)] pub ease: Option<[f64; 4]> }
const TRANSITIONS: &[&str] = &["fade", "dissolve", "fadeblack", "fadewhite", "slideleft", "slideright", "slideup", "slidedown", "wipeleft", "smoothleft", "circleopen", "circleclose", "zoomin", "pixelize", "radial", "flou"];
#[derive(Deserialize, Debug)]
pub struct Overlay { pub png: String, pub x: f64, pub y: f64, pub start: f64, pub end: f64, #[serde(default)] pub fade_in: f64, #[serde(default)] pub fade_out: f64, #[serde(default)] pub dx: f64, #[serde(default)] pub dy: f64, /// Le calque jaillit : il grandit depuis son centre avec un petit rebond (easeOutBack, 0,3 s).
    #[serde(default)] pub pop: bool,
    /// Zoom doux : taille de départ (par exemple 1,25) ; le calque se pose à 100 % en 0,6 s, sans rebond.
    #[serde(default)] pub zoom: f64,
    /// Sortie en zoom doux : le calque grossit jusqu'à cette échelle (par exemple 1,12) pendant son fondu de sortie.
    #[serde(default)] pub zoom_out: f64,
    /// Dérive continue sur toute la durée du calque (pixels du film) : des couches qui glissent à des vitesses différentes donnent la parallaxe.
    #[serde(default)] pub drift_x: f64, #[serde(default)] pub drift_y: f64,
    /// Bande animée d'un mot : `frames` images de `fh` pixels de haut empilées dans le PNG, une par `step` images du film à partir de `start`.
    #[serde(default)] pub frames: u32, #[serde(default)] pub fh: u32, #[serde(default)] pub step: u32,
    /// Séquence d'images (scène 3D rendue image par image par l'interface) : `seq` images `f00000.png`… dans `seq_dir` du dossier du Studio, une par image du film à partir de `start`.
    #[serde(default)] pub seq: u32, #[serde(default)] pub seq_dir: String,
    /// Scène qui ne bouge pas : une seule image (`f00000.png`), tenue pendant tout le calque au lieu d'une image par image du film.
    #[serde(default)] pub seq_still: bool,
    /// Pastille de verre : le fond du film, flouté, derrière cette boîte.
    #[serde(default)] pub glass: Option<Glass> }
#[derive(Deserialize, Debug, Clone, Copy)]
pub struct Glass { pub x: f64, pub y: f64, pub w: f64, pub h: f64, pub radius: f64, pub blur: f64 }
#[derive(Deserialize, Debug)]
pub struct SubLine { pub png: String, pub start: f64, pub end: f64 }
/// Une piste son ajoutée (musique, voix) : à partir de `at` secondes dans la vidéo.
#[derive(Deserialize, Debug)]
pub struct Audio { pub src: String, #[serde(default)] pub at: f64, #[serde(default)] pub from: f64, pub dur: f64, #[serde(default = "one")] pub volume: f64, /// Piste voix : les autres sons baissent quand elle parle (voir `Spec.ducking`).
    #[serde(default)] pub voice: bool }
/// Ducking par piste : profondeur en dB, attaque et retour en secondes, remontée en dB dans les silences de la voix.
#[derive(Deserialize, Debug, Clone)]
pub struct Ducking { pub depth: f64, #[serde(default)] pub attack: f64, #[serde(default)] pub release: f64, #[serde(default)] pub lift: f64,
    /// Profondeur propre à un passage du film (un plan) : prend la place de `depth` entre `from` et `to` ; 0 = la musique ne baisse pas.
    #[serde(default)] pub zones: Vec<DuckZone> }
#[derive(Deserialize, Debug, Clone)]
pub struct DuckZone { pub from: f64, pub to: f64, pub depth: f64 }
/// Normalisation du son à l'export : cible en LUFS et crête vraie maximale en dBTP.
#[derive(Deserialize, Debug, Clone, Copy)]
pub struct Loudness { pub lufs: f64, #[serde(default)] pub peak: f64 }
/// Une piste de sous-titres : une image par réplique (toutes de la même taille), posées à la hauteur `y`. Un seul flux pour ffmpeg, quel que soit le nombre de répliques.
#[derive(Deserialize, Debug)]
pub struct SubTrack { pub y: f64, pub gap: String, pub lines: Vec<SubLine> }
#[derive(Deserialize, Debug)]
pub struct Spec { #[serde(default)] pub audio: Vec<Audio>, #[serde(default)] pub folder: Option<String>, /// Marque posée dans les métadonnées du fichier (ex. « contenu généré par IA »).
 #[serde(default)] pub comment: Option<String>, pub name: String, pub width: u32, pub height: u32, pub fps: f64, #[serde(default)] pub crf: Option<u32>, /** brouillon : encodage le plus rapide, qualité moindre (le film est déjà réduit par l'interface) */ #[serde(default)] pub draft: bool, /** livraison : x264 `slow`, qualité visée relevée (crf 16 au plus), son à 256 kb/s */ #[serde(default)] pub max_quality: bool, pub clips: Vec<Clip>, #[serde(default)] pub overlays: Vec<Overlay>, #[serde(default)] pub subs: Vec<SubTrack>, #[serde(default)] pub srt: Option<String>, /// Une seule image à cet instant (secondes), rangée dans `rendus/` : c'est la vue de l'IA (`video_view`).
    #[serde(default)] pub frame: Option<f64>,
    /// La musique et les sons ajoutés baissent quand le son des plans (la voix) parle.
    #[serde(default)] pub duck: bool,
    /// Ducking par piste (une piste `voice` fait baisser les autres sons) ; prend la place de `duck` quand il est donné.
    #[serde(default)] pub ducking: Option<Ducking>,
    /// Normalisation du son (LUFS cible, crête vraie) à l'export.
    #[serde(default)] pub loudness: Option<Loudness>,
    /// Tempo du film : un temps fort à `first` secondes, puis tous les 60/bpm × every secondes.
    #[serde(default)] pub beat: Option<Beat>,
    /// Écoute : au lieu de l'export, analyse du son du montage (silences, niveau sonore) et courbe en image dans `rendus/`. C'est l'oreille de l'IA (`video_listen`).
    #[serde(default)] pub listen: bool,
    /// Planche-contact : n images régulièrement espacées sur tout le film, rangées en grille de 3 colonnes dans une seule image (`video_sheet`).
    #[serde(default)] pub sheet: Option<u32>,
    /// Planche aux instants donnés (secondes, 12 au plus) au lieu d'instants réguliers : un plan clé par vignette.
    #[serde(default)] pub sheet_at: Vec<f64>,
    /// `true` : les plans lourds (mouvement, effets, étalonnage coûteux) sont rendus à part, plusieurs à la fois, avant la passe finale. Absent ou `false` : tout en une seule passe (voir `parts_to_render`).
    #[serde(default)] pub parallel: Option<bool> }

/// Couleur vide ou #RRGGBB / #RRGGBBAA.
fn hex_ok(k: &str) -> bool { k.is_empty() || ((k.len() == 7 || k.len() == 9) && k.starts_with('#') && k[1..].chars().all(|x| x.is_ascii_hexdigit())) }
/// Courbe cubic-bezier(x1, y1, x2, y2) : ordonnée y pour l'abscisse x (0 à 1), par dichotomie.
pub fn bezier_y(c: &[f64; 4], x: f64) -> f64 {
    if x <= 0.0 { return 0.0; } if x >= 1.0 { return 1.0; }
    let bez = |a: f64, b: f64, u: f64| 3.0 * a * u * (1.0 - u) * (1.0 - u) + 3.0 * b * u * u * (1.0 - u) + u * u * u;
    let (mut lo, mut hi) = (0.0f64, 1.0f64);
    for _ in 0..40 { let u = (lo + hi) / 2.0; if bez(c[0], c[2], u) < x { lo = u; } else { hi = u; } }
    bez(c[1], c[3], (lo + hi) / 2.0)
}
/// La même courbe en expression ffmpeg de la variable `var` (0 à 1) : somme de rampes (segments de droite), sans imbrication.
/// Polynôme de degré 4 qui approche la courbe (exact en 0 et en 1) : `xfade` évalue son expression pour chaque pixel, et une
/// expression longue coûtait plus de 100 s pour 0,5 s de transition ; celle-ci tient en une dizaine d'opérations.
pub fn curve_poly(c: &[f64; 4], var: &str) -> String {
    // p(x) = x + x(1-x)(a + b x + d x²), moindres carrés sur 33 points.
    let (mut m, mut r) = ([[0.0f64; 3]; 3], [0.0f64; 3]);
    for i in 1..32 {
        let x = i as f64 / 32.0; let w = x * (1.0 - x); let basis = [w, w * x, w * x * x]; let y = bezier_y(c, x) - x;
        for j in 0..3 { for k in 0..3 { m[j][k] += basis[j] * basis[k]; } r[j] += basis[j] * y; }
    }
    // Résolution de Gauss 3x3.
    for i in 0..3 {
        let mut p = i; for j in i + 1..3 { if m[j][i].abs() > m[p][i].abs() { p = j; } }
        m.swap(i, p); r.swap(i, p);
        let d = if m[i][i].abs() < 1e-12 { 1e-12 } else { m[i][i] };
        for j in i + 1..3 { let f = m[j][i] / d; for k in i..3 { m[j][k] -= f * m[i][k]; } r[j] -= f * r[i]; }
    }
    let mut co = [0.0f64; 3];
    for i in (0..3).rev() { let mut v = r[i]; for k in i + 1..3 { v -= m[i][k] * co[k]; } co[i] = v / if m[i][i].abs() < 1e-12 { 1e-12 } else { m[i][i] }; }
    format!("clip({v}+{v}*(1-{v})*({}+{v}*({}+{v}*{})),0,1)", num6(co[0]), num6(co[1]), num6(co[2]), v = var)
}
pub fn curve_expr(c: &[f64; 4], var: &str) -> String {
    const N: usize = 16;
    let mut e = String::from("0");
    for i in 0..N {
        let (x0, x1) = (i as f64 / N as f64, (i + 1) as f64 / N as f64);
        let dy = bezier_y(c, x1) - bezier_y(c, x0);
        if dy.abs() < 1e-6 { continue; }
        e.push_str(&format!("+({})*clip(({var}-{})*{},0,1)", num6(dy), num6(x0), N));
    }
    e
}
/// Un nombre pour un graphe de filtres : jamais de zéros inutiles, et jamais « -0 » (ffmpeg lirait `t--0` comme une erreur de syntaxe).
fn num6(v: f64) -> String { let s = format!("{:.5}", v); let t = s.trim_end_matches('0').trim_end_matches('.'); if t.is_empty() || t == "-" || t == "-0" { "0".into() } else { t.to_string() } }
fn num(v: f64) -> String { let s = format!("{:.3}", v); let t = s.trim_end_matches('0').trim_end_matches('.'); if t.is_empty() || t == "-0" { "0".into() } else { t.to_string() } }
fn atempo(speed: f64) -> String {
    let (mut s, mut parts) = (speed, vec![]);
    while s > 2.0 { parts.push("atempo=2".to_string()); s /= 2.0; }
    while s < 0.5 { parts.push("atempo=0.5".to_string()); s /= 0.5; }
    parts.push(format!("atempo={}", num(s))); parts.join(",")
}
pub fn check(spec: &Spec) -> Result<(), String> {
    if spec.name.is_empty() || spec.name.len() > 60 || !spec.name.chars().all(|c| c.is_ascii_alphanumeric() || "._- ".contains(c)) || spec.name.starts_with('.') { return Err("Nom de rendu invalide (lettres, chiffres, . _ - espace).".into()); }
    if !(16..=4096).contains(&spec.width) || !(16..=4096).contains(&spec.height) || spec.width % 2 != 0 || spec.height % 2 != 0 { return Err("Dimensions invalides (16 à 4096, nombres pairs).".into()); }
    if !(1.0..=120.0).contains(&spec.fps) { return Err("Images par seconde : 1 à 120.".into()); }
    if let Some(c) = spec.crf { if !(14..=40).contains(&c) { return Err("Qualité (crf) : 14 à 40.".into()); } }
    if spec.clips.is_empty() || spec.clips.len() > 200 { return Err("Il faut de 1 à 200 plans.".into()); }
    if spec.overlays.len() > 600 { return Err("Trop de calques (600 max, mots animés compris).".into()); }
    for c in &spec.clips {
        if !(c.start >= 0.0 && c.end > c.start && c.end < 86400.0 * 12.0) { return Err(format!("Plan invalide : {}", c.src)); }
        if !(0.25..=4.0).contains(&c.speed) { return Err("Vitesse : 0,25 à 4.".into()); }
        if !(0.0..=4.0).contains(&c.volume) { return Err("Volume : 0 à 4.".into()); }
        if !c.transition.is_empty() && !(TRANSITIONS.contains(&c.transition.as_str()) && (0.05..=2.0).contains(&c.transition_dur)) { return Err("Transition invalide.".into()); }
        let curve_ok = |k: &[f64; 4]| k.iter().all(|v| (0.0..=1.0).contains(v));
        if let Some(cr) = &c.crop { if !(cr.iter().all(|v| (0.0..=1.0).contains(v)) && cr[2] >= 0.02 && cr[3] >= 0.02 && cr[0] + cr[2] <= 1.0001 && cr[1] + cr[3] <= 1.0001) { return Err("Recadrage invalide (x, y, l, h entre 0 et 1, dans l'image).".into()); } }
        if !(0.0..=200.0).contains(&c.transition_radius) || c.transition_curve.as_ref().is_some_and(|k| !curve_ok(k)) { return Err("Transition flou invalide (rayon 0 à 200, courbe entre 0 et 1).".into()); }
        if c.motion.iter().any(|k| k.ease.as_ref().is_some_and(|e| !curve_ok(e))) { return Err("Courbe de mouvement invalide (valeurs entre 0 et 1).".into()); }
        if let Some(w) = &c.window { if !((0.0..=0.3).contains(&w.inset) && (0.0..=400.0).contains(&w.radius) && (0.0..=200.0).contains(&w.blur) && (0.0..=40.0).contains(&w.border_w) && (0.0..=200.0).contains(&w.shadow_blur) && (-100.0..=100.0).contains(&w.shadow_y) && hex_ok(&w.border_color) && hex_ok(&w.shadow_color)) { return Err("Fenêtre de verre invalide.".into()); } }
        if c.motion.len() > 8 || !c.motion.iter().all(|k| (0.0..=1.0).contains(&k.t) && (1.0..=5.0).contains(&k.zoom) && (-1.0..=1.0).contains(&k.x) && (-1.0..=1.0).contains(&k.y) && (-45.0..=45.0).contains(&k.rot)) || c.motion.windows(2).any(|p| p[1].t - p[0].t < 0.009) { return Err("Mouvement invalide.".into()); }
    }
    if spec.subs.len() > 3 { return Err("3 pistes de sous-titres au plus.".into()); }
    for c in &spec.clips { if let Some(k) = &c.color { if k.len() != 7 || !k.starts_with('#') || !k[1..].chars().all(|x| x.is_ascii_hexdigit()) { return Err("Couleur de fond invalide.".into()); } } }
    if spec.audio.len() > 20 { return Err("20 pistes son au plus.".into()); }
    if let Some(d) = &spec.ducking { if !((0.0..=30.0).contains(&d.depth) && (0.0..=5.0).contains(&d.attack) && (0.0..=10.0).contains(&d.release) && (0.0..=12.0).contains(&d.lift) && d.zones.len() <= 64 && d.zones.iter().all(|z| z.from.is_finite() && z.to.is_finite() && z.to > z.from && (0.0..=30.0).contains(&z.depth))) { return Err("Ducking invalide (profondeur 0 à 30 dB, attaque 0 à 5 s, retour 0 à 10 s, remontée 0 à 12 dB).".into()); } }
    if let Some(l) = &spec.loudness { if !((-30.0..=-5.0).contains(&l.lufs) && (-9.0..=0.0).contains(&l.peak)) { return Err("Normalisation invalide (cible -30 à -5 LUFS, crête -9 à 0 dBTP).".into()); } }
    for a in &spec.audio { if !(a.at >= 0.0 && a.from >= 0.0 && a.dur > 0.0 && a.dur < 86400.0 && (0.0..=4.0).contains(&a.volume)) { return Err(format!("Son invalide : {}", a.src)); } }
    if let Some(f) = &spec.folder { if f.is_empty() || f.len() > 40 || !f.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') { return Err("Nom de projet invalide.".into()); } }
    let mut weight = 0usize;
    for t in &spec.subs {
        if t.lines.len() > 4000 || t.gap.len() > 4_000_000 { return Err("Piste de sous-titres trop grande.".into()); }
        for l in &t.lines { weight += l.png.len(); if !(l.end > l.start && l.start >= 0.0 && l.png.len() < 3_000_000) { return Err("Réplique de sous-titre invalide.".into()); } }
    }
    if weight > 150_000_000 { return Err("Sous-titres trop volumineux.".into()); }
    let mut ow = 0usize;
    for o in &spec.overlays {
        if !(o.end > o.start && o.start >= 0.0 && o.fade_in >= 0.0 && o.fade_out >= 0.0 && o.png.len() < 12_000_000) { return Err("Calque invalide.".into()); }
        if o.seq > 0 && !(o.seq <= 7200 && o.frames == 0 && seq_dir_ok(&o.seq_dir)) { return Err("Séquence d'images invalide.".into()); }
        if o.seq_still && o.seq != 1 { return Err("Séquence d'images invalide.".into()); }
        if o.frames > 0 && !(o.fh > 0 && o.frames <= 400 && (1..=20).contains(&o.step.max(1))) { return Err("Bande animée invalide.".into()); }
        if let Some(g) = &o.glass { if !(g.w >= 2.0 && g.h >= 2.0 && g.x >= 0.0 && g.y >= 0.0 && g.x + g.w <= spec.width as f64 + 1.0 && g.y + g.h <= spec.height as f64 + 1.0 && (0.0..=400.0).contains(&g.radius) && (0.0..=200.0).contains(&g.blur)) { return Err("Pastille de verre invalide.".into()); } }
        ow += o.png.len();
    }
    if ow > 150_000_000 { return Err("Calques trop volumineux (150 Mo de PNG au plus).".into()); }
    Ok(())
}
/// Expression ffmpeg d'une valeur du mouvement en fonction de la variable 0 (avancement du plan, 0 à 1) : paliers adoucis entre les étapes.
fn track_expr(keys: &[Key], of: fn(&Key) -> f64) -> String {
    let mut e = num(of(&keys[keys.len() - 1]));
    for p in keys.windows(2).rev() {
        let (a, b) = (&p[0], &p[1]);
        let f = format!("clip((ld(0)-{})/{},0,1)", num(a.t), num(b.t - a.t));
        e = match &a.ease {
            Some(c) => format!("if(lt(ld(0),{}),{}+({})*({}),{e})", num(b.t), num(of(a)), num(of(b) - of(a)), curve_expr(c, &f)),
            None => format!("if(lt(ld(0),{}),{}+({})*({f})*({f})*(3-2*({f})),{e})", num(b.t), num(of(a)), num(of(b) - of(a))),
        };
    }
    e
}
/// Le mouvement de caméra : le filtre `perspective` découpe dans l'image un rectangle qui bouge (au sous-pixel, sans tremblement).
fn camera(keys: &[Key], frames: f64) -> String {
    let z = track_expr(keys, |k| k.zoom); let x = track_expr(keys, |k| k.x); let y = track_expr(keys, |k| k.y); let r = track_expr(keys, |k| k.rot);
    // variables : 0 avancement, 1 zoom, 2 centre x, 3 centre y, 4 angle
    let head = format!("st(0,clip(on/{},0,1));st(1,{z});st(2,W/2+({x})*(W-W/ld(1))/2);st(3,H/2+({y})*(H-H/ld(1))/2);st(4,({r})*PI/180);", num((frames - 1.0).max(1.0)));
    let corner = |i: usize, sx: i32, sy: i32| -> String {
        let (dx, dy) = (format!("({sx})*W/(2*ld(1))"), format!("({sy})*H/(2*ld(1))"));
        format!("x{i}='{head}ld(2)+{dx}*cos(ld(4))-{dy}*sin(ld(4))':y{i}='{head}ld(3)+{dx}*sin(ld(4))+{dy}*cos(ld(4))'")
    };
    format!("perspective={}:{}:{}:{}:sense=source:eval=frame", corner(0, -1, -1), corner(1, 1, -1), corner(2, -1, 1), corner(3, 1, 1))
}
/// Le graphe de filtres complet (écrit dans un fichier : pas de limite d'arguments, pas de guillemets). `n_clip_inputs` : une entrée par plan, puis une par calque.
#[allow(dead_code)]
pub fn filter_graph(spec: &Spec) -> (String, f64) { filter_graph_with(spec, &[]) }
/// `speech` : instants où parle la piste voix (secondes du film), pour le ducking par piste.
pub fn filter_graph_with(spec: &Spec, speech: &[(f64, f64)]) -> (String, f64) { filter_graph_pre(spec, speech, &[]) }
/// Durée d'un plan dans le film (après vitesse).
fn clip_len(c: &Clip) -> f64 { if c.image { c.end - c.start } else { (c.end - c.start) / c.speed } }
/// La transition qui précède un plan est prise sur la fin du plan d'avant, prolongé d'autant (dernière image tenue) : la durée totale ne change pas.
fn into_of(spec: &Spec, i: usize) -> f64 { spec.clips.get(i).filter(|c| i > 0 && !c.transition.is_empty()).map(|c| c.transition_dur).unwrap_or(0.0) }
fn is_blended(spec: &Spec) -> bool { (1..spec.clips.len()).any(|i| into_of(spec, i) > 0.0) }
/// Instant du film où commence chaque plan.
fn clip_starts(spec: &Spec) -> Vec<f64> { let mut t = 0.0; spec.clips.iter().map(|c| { let at = t; t += clip_len(c); at }).collect() }
/// La chaîne vidéo d'un plan, de sa source (entrée ffmpeg `inp`) jusqu'à `[v{i}]` : recadrage, cadre, mouvement, effets sur le rythme, étalonnage, table de couleurs, fenêtre, prolongement pour la transition.
/// `at` : instant du film où le plan commence (les effets sur le rythme en ont besoin). Elle ne dépend que du plan : on peut la rendre seule, dans un autre processus.
fn clip_video_lines(spec: &Spec, i: usize, inp: usize, at: f64) -> Vec<String> {
    let (w, h, fps) = (spec.width, spec.height, num(spec.fps));
    let (c, d) = (&spec.clips[i], clip_len(&spec.clips[i]));
    let mut g: Vec<String> = vec![];
    let blended = is_blended(spec);
    {
        let vf = if c.image { format!("[{inp}:v]trim=duration={},setpts=PTS-STARTPTS", num(d)) } else { format!("[{inp}:v]trim=start={}:end={},setpts=(PTS-STARTPTS)/{}", num(c.start - seek_of(c)), num(c.end - seek_of(c)), num(c.speed)) };
        let vf = match &c.crop { Some(k) => format!("{vf},crop=iw*{}:ih*{}:iw*{}:ih*{}", num6(k[2]), num6(k[3]), num6(k[0]), num6(k[1])), None => vf };
        // out_range=tv : une source en niveaux complets (yuvj420p, fréquente avec les captures d'écran) sortirait sinon trop contrastée.
        let frame = if c.cover { format!("scale={w}:{h}:force_original_aspect_ratio=increase:out_range=tv,crop={w}:{h}") } else { format!("scale={w}:{h}:force_original_aspect_ratio=decrease:out_range=tv,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black") };
        let smooth = c.grade.as_ref().and_then(|g| smooth_filter(g, c.speed, &fps));
        let mut v = format!("{vf},{frame},setsar=1,{},format=yuv420p", smooth.unwrap_or_else(|| format!("fps={fps}")));
        if let Some(gr) = &c.grade { let f = stabilize_filter(gr); if !f.is_empty() { v.push(','); v.push_str(&f); v.push_str(",format=yuv420p"); } }
        if !c.motion.is_empty() { v.push(','); v.push_str(&camera(&c.motion, d * spec.fps)); }
        if let Some(gr) = &c.grade { let f = mblur_filter(gr); if !f.is_empty() { v.push(','); v.push_str(&f); v.push_str(",format=yuv420p"); } }
        if let (Some(b), false) = (&spec.beat, c.fx.is_empty()) { let f = fx_filters(&c.fx, b, at, w, h, c.fx_amount); if !f.is_empty() { v.push(','); v.push_str(&f); v.push_str(",format=yuv420p"); } }
        if let Some(gr) = &c.grade { let f = grade_filter(gr); if !f.is_empty() { v.push(','); v.push_str(&f); v.push_str(",format=yuv420p"); } }
        if let Some(l) = &c.lut {
            let m = if c.lut_mix.is_finite() { c.lut_mix.clamp(0.0, 1.0) } else { 1.0 };
            if m >= 0.999 { v.push_str(&format!(",lut3d=file={l}:interp=tetrahedral,format=yuv420p")); }
            else if m > 0.001 {
                // Dosage : l'image d'origine et l'image passée dans la table, mélangées (m = part de la table).
                g.push(format!("{v},split=2[la{i}][lb{i}]"));
                g.push(format!("[lb{i}]lut3d=file={l}:interp=tetrahedral,format=yuv420p[lc{i}]"));
                v = format!("[la{i}][lc{i}]blend=all_expr='A*{}+B*{}',format=yuv420p", num(1.0 - m), num(m));
            }
        }
        if let Some(win) = &c.window { g.push(format!("{v}[wv{i}]")); window_lines(&mut g, i, win, w, h, spec.fps); v = format!("[wo{i}]null"); }
        let hold = into_of(spec, i + 1);
        if hold > 0.0 { v.push_str(&format!(",tpad=stop_mode=clone:stop_duration={}", num(hold))); }
        if blended { v.push_str(",settb=AVTB"); }
        g.push(format!("{v}[v{i}]"));
    }
    g
}
/// `pre[i]` : numéro d'entrée ffmpeg d'un plan déjà rendu à part (voir `render_clips_apart`) ; il est lu à la place de la chaîne d'origine.
pub fn filter_graph_pre(spec: &Spec, speech: &[(f64, f64)], pre: &[Option<usize>]) -> (String, f64) {
    let (w, h, fps) = (spec.width, spec.height, num(spec.fps));
    let mut g: Vec<String> = vec![]; let mut total = 0.0; let mut cat = String::new(); let mut lengths: Vec<f64> = vec![];
    let into = |i: usize| -> f64 { into_of(spec, i) };
    let blended = is_blended(spec);
    for (i, c) in spec.clips.iter().enumerate() {
        let d = clip_len(c);
        let at = total; total += d; lengths.push(d);
        match pre.get(i).copied().flatten() {
            Some(x) => g.push(format!("[{x}:v]{}[v{i}]", if blended { "settb=AVTB" } else { "null" })),
            None => g.extend(clip_video_lines(spec, i, i, at)),
        }
        g.push(clip_audio_line(i, c, d));
        cat.push_str(&if blended { format!("[a{i}]") } else { format!("[v{i}][a{i}]") });
    }
    if !blended { g.push(format!("{cat}concat=n={}:v=1:a=1[vcat][acat]", spec.clips.len())); }
    else {
        g.push(format!("{cat}concat=n={}:v=0:a=1[acat]", spec.clips.len()));
        let mut acc = "v0".to_string(); let mut at = lengths[0];
        for i in 1..spec.clips.len() {
            let t = into(i);
            if t > 0.0 && spec.clips[i].transition == "flou" {
                // Transition flou : fondu (à la courbe choisie) puis flou gaussien qui monte et retombe, image par image.
                let c = &spec.clips[i];
                let (tr, ex) = match c.transition_curve.as_ref().filter(|k| !is_linear(k)) { Some(k) => ("custom", format!(":expr='st(1,P);st(0,{});A*(1-ld(0))+B*ld(0)'", curve_poly(k, "ld(1)"))), None => ("fade", String::new()) };
                g.push(format!("[{acc}][v{i}]xfade=transition={tr}:duration={}:offset={}{ex},settb=AVTB[xf{i}]", num(t), num(at)));
                g.push(format!("[xf{i}]{}settb=AVTB[x{i}]", blur_steps(c, t, at, spec.fps)));
            }
            else if t > 0.0 { g.push(format!("[{acc}][v{i}]xfade=transition={}:duration={}:offset={},settb=AVTB[x{i}]", spec.clips[i].transition, num(t), num(at))); }
            else { g.push(format!("[{acc}][v{i}]concat=n=2:v=1:a=0,settb=AVTB[x{i}]")); }
            acc = format!("x{i}"); at += lengths[i];
        }
        g.push(format!("[{acc}]null[vcat]"));
    }
    let mut last = "vcat".to_string(); let base = spec.clips.len();
    for (k, o) in spec.overlays.iter().enumerate() {
        let idx = base + k;
        if let Some(gl) = &o.glass {
            // Pastille de verre : le fond du film, flouté, ne se voit que dans la boîte (coins ronds) ; il apparaît et disparaît avec la pastille.
            let (gx, gy, gw, gh) = (gl.x.round().max(0.0), gl.y.round().max(0.0), gl.w.round().max(2.0), gl.h.round().max(2.0));
            let (gx, gy) = (gx.min(w as f64 - 2.0), gy.min(h as f64 - 2.0)); let (gw, gh) = (gw.min(w as f64 - gx), gh.min(h as f64 - gy));
            let r = gl.radius.clamp(0.0, gw.min(gh) / 2.0);
            let mut fe = String::new();
            if o.fade_in > 0.0 { fe.push_str(&format!(",fade=t=in:st={}:d={}:alpha=1", num(o.start), num(o.fade_in))); }
            if o.fade_out > 0.0 { fe.push_str(&format!(",fade=t=out:st={}:d={}:alpha=1", num((o.end - o.fade_out).max(o.start)), num(o.fade_out))); }
            g.push(format!("[{last}]split[ga{k}][gb{k}]"));
            g.push(format!("[gb{k}]crop={}:{}:{}:{},gblur=sigma={}:steps=2,format=gbrap,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='{}',format=rgba{fe}[gm{k}]", num(gw), num(gh), num(gx), num(gy), num(gl.blur.max(0.1)), round_mask(gw, gh, r)));
            g.push(format!("[ga{k}][gm{k}]overlay=x={}:y={}:enable='between(t\\,{}\\,{})':format=auto[gv{k}]", num(gx), num(gy), num(o.start), num(o.end)));
            last = format!("gv{k}");
        }
        let mut f = match (o.frames > 0, png_size(&o.png)) {
            // Scène 3D : la séquence d'images est lue au rythme du film, calée sur le début du calque.
            _ if o.seq > 0 => format!("[{idx}:v]format=rgba,setpts=PTS-STARTPTS+{}/TB", num(o.start)),
            // Bande animée d'un mot : le PNG tient `frames` images empilées ; une seule est lue, choisie par le numéro d'image du film.
            (true, Some((sw, _))) => format!("[{idx}:v]format=rgba,loop=loop=-1:size=1:start=0,setpts=N/({fps}*TB),trim=end={},crop=w={sw}:h={}:x=0:y='{}*clip(floor((n-{})/{}),0,{})':exact=1", num(o.end + 0.2), o.fh, o.fh, (o.start * spec.fps).round() as i64, o.step.max(1), o.frames.saturating_sub(1)),
            _ => format!("[{idx}:v]format=rgba"),
        };
        if o.fade_in > 0.0 { f.push_str(&format!(",fade=t=in:st={}:d={}:alpha=1", num(o.start), num(o.fade_in))); }
        if o.fade_out > 0.0 { f.push_str(&format!(",fade=t=out:st={}:d={}:alpha=1", num((o.end - o.fade_out).max(o.start)), num(o.fade_out))); }
        let zoom = o.zoom.is_finite() && o.zoom > 1.0 && o.zoom <= 3.0;
        let zoom_out = o.zoom_out.is_finite() && o.zoom_out > 1.0 && o.zoom_out <= 3.0 && o.fade_out > 0.0;
        let pop = if o.pop || zoom || zoom_out { png_size(&o.png) } else { None };
        if let Some((w0, h0)) = pop {
            let sc = if zoom || zoom_out {
                let mut parts: Vec<String> = vec![];
                if zoom { let u = format!("min(1\\,max(0\\,(t-{})/0.6))", num(o.start)); parts.push(format!("(1+({})*pow(1-{u}\\,3))", num(o.zoom - 1.0))); }
                // sortie : 1 + (z-1) × (1 - (1-u)³), u = avancement du fondu de sortie
                if zoom_out { let u = format!("min(1\\,max(0\\,(t-{})/{}))", num((o.end - o.fade_out).max(o.start)), num(o.fade_out)); parts.push(format!("(1+({})*(1-pow(1-{u}\\,3)))", num(o.zoom_out - 1.0))); }
                format!("({})", parts.join("*"))
            } else {
                let u = format!("min(1\\,max(0\\,(t-{})/0.3))", num(o.start));
                format!("max(0.02\\,1+2.70158*pow({u}-1\\,3)+1.70158*pow({u}-1\\,2))")
            };
            f.push_str(&format!(",scale=w='max(2\\,trunc({w0}*{sc}/2)*2)':h='max(2\\,trunc({h0}*{sc}/2)*2)':eval=frame:flags=bilinear"));
            g.push(format!("{f}[o{k}]"));
            let (cx, cy) = (o.x + w0 as f64 / 2.0, o.y + h0 as f64 / 2.0);
            g.push(format!("[{last}][o{k}]overlay=x='{}-w/2':y='{}-h/2':eval=frame:enable='between(t\\,{}\\,{})':format=auto[vo{k}]", num(cx), num(cy), num(o.start), num(o.end)));
        } else {
        g.push(format!("{f}[o{k}]"));
        let d = if o.fade_in > 0.0 { o.fade_in } else { 0.001 };
        let x = if o.dx != 0.0 { format!("{}+({})*(1-min(1\\,max(0\\,(t-{})/{})))", num(o.x), num(o.dx), num(o.start), num(d)) } else { num(o.x) };
        let y = if o.dy != 0.0 { format!("{}+({})*(1-min(1\\,max(0\\,(t-{})/{})))", num(o.y), num(o.dy), num(o.start), num(d)) } else { num(o.y) };
        let span = (o.end - o.start).max(0.001);
        let x = if o.drift_x.is_finite() && o.drift_x != 0.0 { format!("({x})+({})*(t-{})/{}", num(o.drift_x), num(o.start), num(span)) } else { x };
        let y = if o.drift_y.is_finite() && o.drift_y != 0.0 { format!("({y})+({})*(t-{})/{}", num(o.drift_y), num(o.start), num(span)) } else { y };
        g.push(format!("[{last}][o{k}]overlay=x='{x}':y='{y}':enable='between(t\\,{}\\,{})':format=auto[vo{k}]", num(o.start), num(o.end)));
        }
        last = format!("vo{k}");
    }
    let mut idx = base + spec.overlays.len();
    for (k, t) in spec.subs.iter().enumerate() {
        if t.lines.is_empty() { continue; }
        g.push(format!("[{idx}:v]fps={fps},format=rgba[sk{k}]"));
        g.push(format!("[{last}][sk{k}]overlay=x=0:y={}:format=auto:eof_action=pass[vs{k}]", num(t.y)));
        last = format!("vs{k}"); idx += 1;
    }
    g.push(format!("[{last}]null[vout]"));
    g.extend(audio_mix(spec, idx, speech));
    (g.join(";\n"), total)
}
/// Ligne de filtre de l'audio d'un plan : son propre son (rogné, à la vitesse du plan) ou du silence.
/// Voix plus nette : graves coupés, souffle réduit (`afftdn`, bruit de fond supposé à -40 dB), niveau égalisé. Vide quand `clean` est nul.
pub fn voice_clean(clean: f64) -> String {
    let k = if clean.is_finite() { clean.clamp(0.0, 1.0) } else { 0.0 };
    if k <= 0.0 { return String::new(); }
    format!("highpass=f=80,afftdn=nr={}:nf=-40,acompressor=threshold=-20dB:ratio={}:attack=10:release=250,", num(6.0 + 18.0 * k), num(2.0 + 2.0 * k))
}
fn clip_audio_line(i: usize, c: &Clip, d: f64) -> String {
    if c.audio && !c.image { format!("[{i}:a]atrim=start={}:end={},asetpts=PTS-STARTPTS,{},{}volume={},aresample=48000,aformat=channel_layouts=stereo[a{i}]", num(c.start - seek_of(c)), num(c.end - seek_of(c)), atempo(c.speed), voice_clean(c.clean), num(c.volume)) }
    else { format!("anullsrc=r=48000:cl=stereo,atrim=duration={},asetpts=PTS-STARTPTS[a{i}]", num(d)) }
}
/// Masque de coins ronds (expression de `geq`) pour une boîte l × h de rayon r : 255 dedans, 0 dehors, bord adouci d'un pixel.
fn hyp(a: &str, b: &str) -> String { format!("sqrt(({a})*({a})+({b})*({b}))") }
fn round_mask(w: f64, h: f64, r: f64) -> String { round_mask_amp(w, h, r, 255.0) }
fn round_mask_amp(w: f64, h: f64, r: f64, amp: f64) -> String {
    {
        let d = hyp(&format!("max(max({}-X,X-({}-1-{})),0)", num(r), num(w), num(r)), &format!("max(max({}-Y,Y-({}-1-{})),0)", num(r), num(h), num(r)));
        format!("{}*clip({}+0.5-{d},0,1)", num(amp), num(r))
    }
}
/// Anneau de contour : le masque extérieur moins le masque intérieur (réduit de `bw` pixels de chaque côté).
fn ring_mask(w: f64, h: f64, r: f64, bw: f64, amp: f64) -> String {
    let (w2, h2, r2) = ((w - 2.0 * bw).max(1.0), (h - 2.0 * bw).max(1.0), (r - bw).max(0.0));
    let di = hyp(&format!("max(max({}-(X-{}),(X-{})-({}-1-{})),0)", num(r2), num(bw), num(bw), num(w2), num(r2)), &format!("max(max({}-(Y-{}),(Y-{})-({}-1-{})),0)", num(r2), num(bw), num(bw), num(h2), num(r2)));
    let inner = format!("clip({}+0.5-{di},0,1)", num(r2));
    let d = hyp(&format!("max(max({}-X,X-({}-1-{})),0)", num(r), num(w), num(r)), &format!("max(max({}-Y,Y-({}-1-{})),0)", num(r), num(h), num(r)));
    format!("{}*clip({}+0.5-{d},0,1)*(1-{inner})", num(amp), num(r))
}
fn rgb_of(k: &str, d: (u8, u8, u8, f64)) -> (u8, u8, u8, f64) {
    if !(k.len() == 7 || k.len() == 9) || !k.starts_with('#') { return d; }
    let p = |i: usize| u8::from_str_radix(&k[i..i + 2], 16).unwrap_or(0);
    (p(1), p(3), p(5), if k.len() == 9 { p(7) as f64 / 255.0 } else { 1.0 })
}
fn is_linear(k: &[f64; 4]) -> bool { (k[0] - 0.0).abs() < 1e-6 && (k[1] - 0.0).abs() < 1e-6 && (k[2] - 1.0).abs() < 1e-6 && (k[3] - 1.0).abs() < 1e-6 }
/// Le flou de la transition « flou » : une suite de `gblur`, chacun actif pendant une image (au plus 24 par transition), dont l'écart-type suit
/// rayon × sin(π × avancement adouci) : net aux deux bouts, le plus flou au milieu. La transition commence à `at` et dure `t` secondes.
fn blur_steps(c: &Clip, t: f64, at: f64, fps: f64) -> String {
    let radius = if c.transition_radius > 0.0 { c.transition_radius } else { 24.0 };
    let n = ((t * fps).ceil() as usize).clamp(2, 24);
    let mut out = String::new();
    for k in 0..n {
        let u = (k as f64 + 0.5) / n as f64;
        let p = c.transition_curve.as_ref().map(|cv| bezier_y(cv, u)).unwrap_or(u);
        let sigma = radius * (std::f64::consts::PI * p).sin();
        if sigma < 0.3 { continue; }
        let (a, b) = (at + t * k as f64 / n as f64, at + t * (k as f64 + 1.0) / n as f64);
        out.push_str(&format!("gblur=sigma={}:steps=2:enable='gte(t,{})*lt(t,{})',", num(sigma), num(a), num(b)));
    }
    if out.is_empty() { "null,".into() } else { out }
}
/// Fenêtre de verre autour d'un plan (`[wv{i}]` → `[wo{i}]`) : fond = le plan lui-même, flouté et assombri ; devant, le plan réduit
/// (coins ronds), son ombre et son contour. Les calques fixes (masque, ombre, contour) sont calculés une seule fois puis répétés.
fn window_lines(g: &mut Vec<String>, i: usize, win: &Window, w: u32, h: u32, fps: f64) {
    let ev = |v: f64| ((v / 2.0).floor() * 2.0).max(2.0);
    let (iw, ih) = (ev(w as f64 * (1.0 - 2.0 * win.inset)), ev(h as f64 * (1.0 - 2.0 * win.inset)));
    let (ox, oy) = (((w as f64 - iw) / 2.0).floor(), ((h as f64 - ih) / 2.0).floor());
    let r = win.radius.min(iw.min(ih) / 2.0);
    let fp = num(fps);
    let still = format!("loop=loop=-1:size=1:start=0,setpts=N/({fp}*TB),trim=duration=3600");
    g.push(format!("[wv{i}]split=2[wg{i}][wf{i}]"));
    g.push(format!("[wg{i}]{}eq=brightness=-0.15:saturation=0.85,format=yuv420p[wb{i}]", if win.blur > 0.0 { format!("scale={}:{}:flags=bilinear,gblur=sigma={}:steps=2,scale={w}:{h}:flags=bilinear,", ev(w as f64 / 4.0), ev(h as f64 / 4.0), num((win.blur / 4.0).max(0.1))) } else { String::new() }));
    g.push(format!("color=c=black:s={}x{}:r=1:d=1,format=gray,geq=lum='{}',{still}[wm{i}]", num(iw), num(ih), round_mask(iw, ih, r)));
    g.push(format!("[wf{i}]scale={}:{},format=rgba[wfs{i}]", num(iw), num(ih)));
    g.push(format!("[wfs{i}][wm{i}]alphamerge[wfm{i}]"));
    let (_, _, _, sa) = rgb_of(&win.shadow_color, (0, 0, 0, 0.4));
    if win.shadow_blur > 0.0 && sa > 0.0 {
        g.push(format!("color=c=black:s={}x{}:r=1:d=1,format=gbrap,geq=r=0:g=0:b=0:a='{}',format=rgba,pad={w}:{h}:{}:{}:color=black@0,gblur=sigma={}:steps=2,{still}[wsh{i}]", num(iw), num(ih), round_mask_amp(iw, ih, r, 255.0 * sa), num(ox), num(oy + win.shadow_y), num(win.shadow_blur / 2.0)));
    }
    let (br, bg, bb, ba) = rgb_of(&win.border_color, (255, 255, 255, 0.2));
    let ring = win.border_w > 0.0 && ba > 0.0;
    if ring { g.push(format!("color=c=black:s={}x{}:r=1:d=1,format=gbrap,geq=r={br}:g={bg}:b={bb}:a='{}',format=rgba,{still}[wr{i}]", num(iw), num(ih), ring_mask(iw, ih, r, win.border_w.max(1.0), 255.0 * ba))); }
    let mut cur = format!("wb{i}");
    if win.shadow_blur > 0.0 && sa > 0.0 { g.push(format!("[{cur}][wsh{i}]overlay=x=0:y=0:shortest=1:format=auto[ws{i}]")); cur = format!("ws{i}"); }
    g.push(format!("[{cur}][wfm{i}]overlay=x={}:y={}:shortest=1:format=auto[wc{i}]", num(ox), num(oy)));
    if ring { g.push(format!("[wc{i}][wr{i}]overlay=x={}:y={}:shortest=1:format=auto,format=yuv420p[wo{i}]", num(ox), num(oy))); }
    else { g.push(format!("[wc{i}]format=yuv420p[wo{i}]")); }
}
/// Les sons ajoutés (musique, voix) puis leur mélange avec l'audio des plans `[acat]` : `[aout]`. `idx` : numéro de la première entrée son.
/// Trois façons : mélange simple ; ancien ducking (la musique baisse sous le son des plans, chaîne latérale) ; ducking par piste
/// (la piste `voice` fait baisser les autres sons de `depth` dB, avec attaque et retour, et les remonte de `lift` dB dans ses silences).
fn audio_mix(spec: &Spec, idx: usize, speech: &[(f64, f64)]) -> Vec<String> {
    let mut g: Vec<String> = vec![];
    if spec.audio.is_empty() { return g; }
    let by_voice = spec.ducking.is_some() && spec.audio.iter().any(|a| a.voice) && spec.audio.iter().any(|a| !a.voice);
    let duck = spec.duck && !by_voice;
    let mut mix = String::from(if duck { "" } else { "[acat]" });
    for (k, a) in spec.audio.iter().enumerate() {
        let ms = (a.at * 1000.0).round() as u64;
        g.push(format!("[{}:a]atrim=start={}:end={},asetpts=PTS-STARTPTS,volume={},aresample=48000,aformat=channel_layouts=stereo,adelay={ms}|{ms}[m{k}]", idx + k, num(a.from), num(a.from + a.dur), num(a.volume)));
        if !by_voice { mix.push_str(&format!("[m{k}]")); }
    }
    if by_voice {
        let d = spec.ducking.as_ref().unwrap();
        let (voices, others): (Vec<usize>, Vec<usize>) = (0..spec.audio.len()).partition(|k| spec.audio[*k].voice);
        let join = |ks: &[usize], out: &str| -> String { let ins: String = ks.iter().map(|k| format!("[m{k}]")).collect(); format!("{ins}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0[{out}]", ks.len()) };
        g.push(join(&voices, "mvoice")); g.push(join(&others, "mmus"));
        g.push(format!("[mmus]volume='{}':eval=frame[mmusd]", duck_gain(d, speech)));
        g.push("[acat][mvoice][mmusd]amix=inputs=3:duration=first:dropout_transition=0:normalize=0[aout]".into());
    } else if duck {
        // Musique mélangée, puis compressée par la voix (le son des plans) : elle baisse quand on parle et remonte ensuite.
        g.push(format!("{mix}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0[mus]", spec.audio.len()));
        g.push("[acat]asplit=2[acv][acs]".into());
        g.push("[mus][acs]sidechaincompress=threshold=0.03:ratio=10:attack=30:release=500:makeup=1[musd]".into());
        g.push("[acv][musd]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]".into());
    } else {
        g.push(format!("{mix}amix=inputs={}:duration=first:dropout_transition=0:normalize=0[aout]", spec.audio.len() + 1));
    }
    g
}
/// Le seul son du film (audio des plans, sons ajoutés, ducking) : sert à mesurer le niveau avant de le normaliser. Même numérotation d'entrées que le graphe complet.
fn audio_only_graph(spec: &Spec, speech: &[(f64, f64)]) -> String {
    let mut g: Vec<String> = vec![]; let mut cat = String::new();
    for (i, c) in spec.clips.iter().enumerate() { let d = if c.image { c.end - c.start } else { (c.end - c.start) / c.speed }; g.push(clip_audio_line(i, c, d)); cat.push_str(&format!("[a{i}]")); }
    g.push(format!("{cat}concat=n={}:v=0:a=1[acat]", spec.clips.len()));
    let base = spec.clips.len() + spec.overlays.len() + spec.subs.iter().filter(|t| !t.lines.is_empty()).count();
    g.extend(audio_mix(spec, base, speech));
    g.join(";\n")
}
/// Gain (facteur linéaire, expression ffmpeg du temps `t`) des sons baissés par la voix : `lift` dB hors voix, `-depth` dB pendant qu'elle parle,
/// rampes d'attaque (finie quand la voix commence : on sait d'avance) et de retour (après la fin de la phrase).
fn duck_gain(d: &Ducking, speech: &[(f64, f64)]) -> String {
    let att = d.attack.max(0.005); let rel = d.release.max(0.005);
    let mut s = String::from("0");
    for (a, b) in speech.iter().take(400) { s = format!("max({s},min(clip((t-({}))/{},0,1),clip(({}-t)/{},0,1)))", num(a - att), num(att), num(b + rel), num(rel)); }
    if d.zones.is_empty() { return format!("pow(10,({}-({})*{s})/20)", num(d.lift), num(d.lift + d.depth)); }
    // Profondeur par passage : la première zone qui contient l'instant l'emporte, sinon la profondeur du film.
    let depth = d.zones.iter().rev().fold(num(d.depth), |rest, z| format!("if(between(t,{},{}),{},{rest})", num(z.from), num(z.to), num(z.depth)));
    format!("pow(10,({}-({}+{depth})*{s})/20)", num(d.lift), num(d.lift))
}
/// Passages parlés d'une piste d'après le journal de `silencedetect` : le complément des silences dans [0, dur].
pub fn speech_from_log(log: &str, dur: f64) -> Vec<(f64, f64)> {
    let mut silences: Vec<(f64, f64)> = vec![]; let mut open: Option<f64> = None;
    for l in log.lines() {
        if let Some(i) = l.find("silence_start:") { open = l[i + 14..].split_whitespace().next().and_then(|x| x.parse().ok()); }
        else if let Some(i) = l.find("silence_end:") { if let (Some(a), Some(b)) = (open.take(), l[i + 12..].split_whitespace().next().and_then(|x| x.parse::<f64>().ok())) { silences.push((a.max(0.0), b)); } }
    }
    if let Some(a) = open { silences.push((a.max(0.0), dur)); }
    let mut out = vec![]; let mut cur = 0.0;
    for (a, b) in silences { if a - cur > 0.05 { out.push((cur, a.min(dur))); } cur = cur.max(b); }
    if dur - cur > 0.05 { out.push((cur, dur)); }
    out
}
/// Les passages où parle une piste voix (instants du film), mesurés sur le fichier lui-même.
fn speech_intervals(root: &str, a: &Audio) -> Vec<(f64, f64)> {
    let Ok(p) = safe_join(root, &a.src) else { return vec![(a.at, a.at + a.dur)] };
    let Ok(o) = cmd("ffmpeg").args(["-hide_banner", "-nostats", "-ss", &num(a.from), "-t", &num(a.dur), "-i"]).arg(&p).args(["-vn", "-af", "silencedetect=noise=-35dB:d=0.4", "-f", "null", "-"]).output() else { return vec![(a.at, a.at + a.dur)] };
    speech_from_log(&String::from_utf8_lossy(&o.stderr), a.dur).into_iter().map(|(x, y)| (a.at + x, a.at + y)).collect()
}
/// Mesures d'un passage `loudnorm` (première passe), lues dans son JSON.
#[derive(Debug, PartialEq)]
pub struct Measured { pub i: f64, pub tp: f64, pub lra: f64, pub thresh: f64, pub offset: f64 }
pub fn parse_loudnorm(log: &str) -> Option<Measured> {
    let at = log.rfind("\"input_i\"")?; let open = log[..at].rfind('{')?; let close = at + log[at..].find('}')?;
    let v: serde_json::Value = serde_json::from_str(&log[open..=close]).ok()?;
    let f = |k: &str| v[k].as_str().and_then(|x| x.parse::<f64>().ok()).or_else(|| v[k].as_f64());
    let m = Measured { i: f("input_i")?, tp: f("input_tp")?, lra: f("input_lra")?, thresh: f("input_thresh")?, offset: f("target_offset")? };
    if m.i.is_finite() && m.i > -70.0 && m.thresh.is_finite() { Some(m) } else { None }
}
/// Deuxième passe : normalisation linéaire aux mesures de la première, puis limiteur de crête (crête vraie visée = `peak`).
pub fn loudnorm_filter(l: &Loudness, m: &Measured) -> String {
    let peak = if l.peak == 0.0 { -1.0 } else { l.peak };
    format!("loudnorm=I={}:TP={}:LRA=11:measured_I={}:measured_TP={}:measured_LRA={}:measured_thresh={}:offset={}:linear=true,aresample=48000,alimiter=limit={}:level=disabled:attack=3:release=40,aformat=channel_layouts=stereo", num(l.lufs), num(peak - 0.3), num(m.i), num(m.tp), num(m.lra), num(m.thresh), num(m.offset), num(10f64.powf((peak - 0.3) / 20.0)))
}
/// Largeur et hauteur d'un PNG (en-tête IHDR), lues dans le début de son base64.
fn png_size(b64: &str) -> Option<(u32, u32)> {
    let b = decode_b64(&b64.chars().take(160).collect::<String>()).ok()?;
    if b.len() < 24 { return None; }
    Some((u32::from_be_bytes([b[16], b[17], b[18], b[19]]), u32::from_be_bytes([b[20], b[21], b[22], b[23]])))
}
pub fn decode_b64(s: &str) -> Result<Vec<u8>, String> {
    let s = s.split(',').last().unwrap_or(""); let mut out = Vec::with_capacity(s.len() * 3 / 4); let (mut acc, mut bits) = (0u32, 0);
    for c in s.bytes() {
        let v = match c { b'A'..=b'Z' => c - b'A', b'a'..=b'z' => c - b'a' + 26, b'0'..=b'9' => c - b'0' + 52, b'+' => 62, b'/' => 63, b'=' | b'\n' | b'\r' | b' ' => continue, _ => return Err("Image invalide".into()) };
        acc = (acc << 6) | v as u32; bits += 6; if bits >= 8 { bits -= 8; out.push((acc >> bits) as u8); acc &= (1 << bits) - 1; }
    }
    if out.len() < 8 || &out[1..4] != b"PNG" { return Err("Le calque n'est pas un PNG".into()); }
    Ok(out)
}
pub fn encode_b64(b: &[u8]) -> String {
    const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(b.len() * 4 / 3 + 4);
    for ch in b.chunks(3) {
        let n = (ch[0] as u32) << 16 | (*ch.get(1).unwrap_or(&0) as u32) << 8 | *ch.get(2).unwrap_or(&0) as u32;
        for i in 0..4 { if i <= ch.len() { out.push(T[(n >> (18 - 6 * i) & 63) as usize] as char); } else { out.push('='); } }
    }
    out
}
/// Une image du studio lue pour l'aperçu (la fenêtre ne lit pas les fichiers locaux) : data URL, 12 Mo au plus, png ou jpeg seulement.
#[tauri::command(async)]
pub fn studio_image(root: String, rel: String) -> Result<String, String> {
    let f = safe_join(&root, &rel)?;
    let ext = rel.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let mime = match ext.as_str() { "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", _ => return Err("Image : png ou jpeg seulement.".into()) };
    let len = std::fs::metadata(&f).map_err(|e| e.to_string())?.len();
    if len > 12_000_000 { return Err("Image trop lourde (12 Mo au plus).".into()); }
    let bytes = std::fs::read(&f).map_err(|e| e.to_string())?;
    Ok(format!("data:{mime};base64,{}", encode_b64(&bytes)))
}
/// Aperçu d'une référence pour l'IA et l'écran : planche de 12 images réparties sur la vidéo, ou l'image elle-même réduite.
/// Rien n'est écrit dans le dossier : l'image sort de ffmpeg et repart en `data:`.
#[tauri::command(async)]
pub fn studio_board(root: String, rel: String) -> Result<String, String> {
    let f = safe_join(&root, &rel)?;
    let ext = rel.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let filter = if matches!(ext.as_str(), "png" | "jpg" | "jpeg") {
        "scale='min(1280,iw)':-2".to_string()
    } else {
        let p = studio_probe(root, rel.clone())?;
        if !p.video || p.duration <= 0.0 { return Err("Ce fichier n'a pas d'image.".into()); }
        format!("fps={:.5},scale=320:-2,tile=4x3:padding=4:color=white", 12.0 / p.duration)
    };
    let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(&f).args(["-vf", &filter, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "mjpeg", "-q:v", "4", "pipe:1"]).output()
        .map_err(|_| "ffmpeg introuvable : installe ffmpeg et relance Vaultimate".to_string())?;
    if !o.status.success() || o.stdout.is_empty() { return Err("La planche n'a pas pu être faite.".into()); }
    Ok(format!("data:image/jpeg;base64,{}", encode_b64(&o.stdout)))
}

/// Dossier des fichiers déposés comme références, sous `medias/` pour rester dans la structure du Studio.
const REFERENCES: &str = "medias/references";
const MAX_DROP: usize = 500 * 1024 * 1024;
/// Range un fichier déposé sur la fenêtre, sans jamais écraser. Seul le nom est repris, jamais un chemin.
pub fn keep_reference(root: &str, name: &str, bytes: &[u8]) -> Result<String, String> {
    let name: String = name.rsplit(['/', '\\']).next().unwrap_or("").chars().filter(|c| !c.is_control() && !":*?\"<>|".contains(*c)).collect();
    let (stem, ext) = name.rsplit_once('.').ok_or("Fichier sans extension")?;
    let ext = ext.to_ascii_lowercase();
    if !matches!(ext.as_str(), "mp4" | "mov" | "mkv" | "webm" | "avi" | "m4v" | "png" | "jpg" | "jpeg") { return Err(format!("Seulement des vidéos, PNG ou JPG : {name}")); }
    let stem: String = stem.trim_start_matches('.').trim().chars().take(80).collect();
    if stem.is_empty() { return Err("Nom de fichier refusé".into()); }
    if bytes.is_empty() || bytes.len() > MAX_DROP { return Err("Fichier vide ou de plus de 500 Mo".into()); }
    let base = Path::new(root).canonicalize().map_err(|e| e.to_string())?;
    let dir = base.join(REFERENCES);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if !dir.canonicalize().map_err(|e| e.to_string())?.starts_with(&base) { return Err("dossier refusé".into()); }
    let mut file = format!("{stem}.{ext}");
    let mut n = 2;
    while dir.join(&file).exists() { file = format!("{stem}-{n}.{ext}"); n += 1; }
    std::fs::write(dir.join(&file), bytes).map_err(|e| e.to_string())?;
    Ok(format!("{REFERENCES}/{file}"))
}
/// Dépôt depuis la fenêtre : le corps est le fichier, les en-têtes donnent le nom et le dossier (encodés pour une adresse).
#[tauri::command(async)]
pub fn studio_receive(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let head = |k: &str| -> Result<String, String> { request.headers().get(k).and_then(|v| v.to_str().ok()).map(percent_decode).ok_or_else(|| format!("en-tête {k} manquant")) };
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("corps de fichier attendu".into()) };
    keep_reference(&head("x-root")?, &head("x-name")?, bytes)
}
pub(crate) fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let (mut out, mut i) = (Vec::with_capacity(b.len()), 0);
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() { if let Some(x) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) { out.push(x); i += 3; continue; } }
        out.push(b[i]); i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Une police du dossier du Studio (`polices/`, et l'ancien `marque/polices`), lue pour la fenêtre : nom du fichier et contenu en base64.
#[derive(Serialize)]
pub struct FontFile { pub name: String, pub data: String }
/// Les polices déposées dans `<Studio>/polices` (et l'ancien `<Studio>/marque/polices`) : woff2, woff, ttf, otf ; 8 Mo et 40 fichiers au plus.
/// Rien n'est téléchargé ici : seuls les fichiers déjà présents sont lus (un pack de polices installé y range les siens).
#[tauri::command(async)]
pub fn studio_fonts(root: String) -> Vec<FontFile> {
    let mut files: Vec<PathBuf> = vec![];
    // `polices/` (déposées à la main), `polices/<pack>/` (packs installés) et l'ancien `marque/polices`.
    let mut dirs = vec![Path::new(&root).join("polices")];
    if let Ok(rd) = std::fs::read_dir(Path::new(&root).join("polices")) { let mut subs: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect(); subs.sort(); dirs.extend(subs); }
    dirs.push(Path::new(&root).join("marque").join("polices"));
    for dir in dirs {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        let mut found: Vec<PathBuf> = rd.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.is_file() && matches!(p.extension().and_then(|x| x.to_str()).map(|x| x.to_ascii_lowercase()).as_deref(), Some("woff2" | "woff" | "ttf" | "otf"))).collect();
        found.sort();
        for p in found { if !files.iter().any(|f| f.file_name() == p.file_name()) { files.push(p); } }
    }
    let base = Path::new(&root).canonicalize().ok();
    let mut out = vec![];
    for p in files.into_iter().take(40) {
        if let (Ok(real), Some(b)) = (p.canonicalize(), &base) { if !real.starts_with(b) { continue; } }
        if std::fs::metadata(&p).map(|m| m.len() > 8_000_000).unwrap_or(true) { continue; }
        if let (Ok(bytes), Some(name)) = (std::fs::read(&p), p.file_name().and_then(|n| n.to_str())) { out.push(FontFile { name: name.to_string(), data: encode_b64(&bytes) }); }
    }
    out
}
fn free_name(dir: &Path, name: &str, ext: &str) -> PathBuf {
    let base = name.trim().replace(' ', "-");
    let mut p = dir.join(format!("{base}.{ext}")); let mut n = 2;
    while p.exists() { p = dir.join(format!("{base}-{n}.{ext}")); n += 1; }
    p
}
#[cfg(test)]
static TESTS_RENDU: std::sync::Mutex<()> = std::sync::Mutex::new(());
/// Demande d'annulation du rendu en cours (un seul rendu à la fois).
static CANCEL: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
#[tauri::command]
pub fn studio_cancel() { CANCEL.store(true, std::sync::atomic::Ordering::SeqCst); }
#[derive(Serialize, Debug)]
pub struct Rendered { pub out: String, pub seconds: f64, #[serde(default)] pub log: String, /// Vrai quand la réponse vient de la mémoire : même demande, mêmes fichiers, résultat déjà rendu.
    #[serde(default)] pub cached: bool,
    /// Chemin complet de la copie déposée dans Téléchargements\Vaultimate (exports finaux seulement).
    #[serde(default)] pub copy: Option<String>,
    /// Pourquoi la copie n'a pas pu se faire : l'export, lui, a réussi.
    #[serde(default)] pub copy_err: Option<String> }

/// Copie `src` dans `dir` sous son nom, ou « nom 2.ext », « nom 3.ext »… : jamais d'écrasement.
pub fn copy_unique(src: &Path, dir: &Path) -> Result<PathBuf, String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let name = src.file_name().and_then(|n| n.to_str()).ok_or("nom illisible")?;
    let (stem, ext) = match name.rsplit_once('.') { Some((s, e)) => (s, format!(".{e}")), None => (name, String::new()) };
    let mut target = dir.join(name);
    let mut n = 2;
    while target.exists() { target = dir.join(format!("{stem} {n}{ext}")); n += 1; }
    std::fs::copy(src, &target).map_err(|e| e.to_string())?;
    Ok(target)
}

fn exports_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    Ok(app.path().download_dir().map_err(|e| format!("dossier Téléchargements introuvable : {e}"))?.join("Vaultimate"))
}

/// Ouvre Téléchargements\Vaultimate dans l'explorateur du système (action humaine).
#[tauri::command(async)]
pub fn export_folder_open(app: tauri::AppHandle) -> Result<(), String> {
    let dir = exports_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(target_os = "windows")] let prog = "explorer";
    #[cfg(target_os = "macos")] let prog = "open";
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))] let prog = "xdg-open";
    Command::new(prog).arg(&dir).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn studio_render(app: tauri::AppHandle, root: String, spec: String) -> Result<Rendered, String> {
    use tauri::Emitter;
    let mut r = render(root.clone(), spec, &|p| { let _ = app.emit("render-progress", p); })?;
    // Un export final (pas une vue ni une écoute pour l'IA) est aussi déposé dans Téléchargements\Vaultimate.
    if r.out.starts_with("exports/") {
        match exports_dir(&app).and_then(|d| copy_unique(&safe_join(&root, &r.out)?, &d)) {
            Ok(p) => r.copy = Some(p.display().to_string()),
            Err(e) => r.copy_err = Some(e),
        }
    }
    Ok(r)
}
/// Mémoire des rendus d'observation (image, écoute, planche) : la même demande sur les mêmes fichiers rend le même résultat sans refaire ffmpeg.
/// Clé = demande entière (plans, calques, réglages) + taille et date de chaque fichier source ; un fichier modifié ou une demande changée refait le rendu.
/// Les exports ne passent jamais par là. Rien n'est écrit sur le disque : la mémoire s'efface à la fermeture.
static VIEWS: std::sync::Mutex<Vec<(u64, Rendered)>> = std::sync::Mutex::new(Vec::new());
const VIEWS_MAX: usize = 48;
fn view_key(root: &str, raw: &str, spec: &Spec) -> Option<u64> {
    use std::hash::{Hash, Hasher};
    if !(spec.frame.is_some() || spec.listen || spec.sheet.is_some() || !spec.sheet_at.is_empty()) { return None; }
    let mut h = std::collections::hash_map::DefaultHasher::new(); root.hash(&mut h); raw.hash(&mut h);
    let srcs = spec.clips.iter().filter(|c| c.color.is_none()).map(|c| &c.src).chain(spec.audio.iter().map(|a| &a.src));
    for src in srcs {
        let m = std::fs::metadata(safe_join(root, src).ok()?).ok()?;
        m.len().hash(&mut h); m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_nanos()).hash(&mut h);
    }
    Some(h.finish())
}
pub fn render(root: String, spec: String, progress: &dyn Fn(f64)) -> Result<Rendered, String> {
    let parsed: Spec = serde_json::from_str(&spec).map_err(|e| format!("Plan de rendu illisible : {e}"))?;
    let key = view_key(&root, &spec, &parsed);
    if let Some(k) = key {
        let hit = VIEWS.lock().ok().and_then(|v| v.iter().find(|(x, r)| *x == k && Path::new(&root).join(&r.out).exists()).map(|(_, r)| Rendered { out: r.out.clone(), seconds: 0.0, log: r.log.clone(), cached: true, copy: None, copy_err: None }));
        if let Some(r) = hit { return Ok(r); }
    }
    let r = render_fresh(root, spec, progress)?;
    if let (Some(k), Ok(mut v)) = (key, VIEWS.lock()) { v.retain(|(x, _)| *x != k); if v.len() >= VIEWS_MAX { v.remove(0); } v.push((k, Rendered { out: r.out.clone(), seconds: r.seconds, log: r.log.clone(), cached: false, copy: None, copy_err: None })); }
    Ok(r)
}
/// Encodeur H.264 : x264 s'il est dans ce ffmpeg ; sinon celui du système (une build LGPL de ffmpeg n'a pas x264, et laisse l'encodage H.264 au système ou à OpenH264).
pub struct Encoder { pub name: String, pub args: Vec<String> }
const ENCODERS: &[&str] = &["libx264", "h264_videotoolbox", "h264_mf", "h264_nvenc", "h264_qsv", "libopenh264"];
/// Qualité Media Foundation (0 à 100, plus haut = mieux) pour un `crf` : 21 (export normal) donne 85, 16 (qualité maximale) donne 95.
fn mf_quality(crf: u32) -> u32 { (127u32.saturating_sub(2 * crf.min(51))).clamp(40, 100) }
/// Premier encodeur connu présent dans la liste `ffmpeg -encoders`, et ses réglages (qualité visée `crf`, 0 à 51, plus bas = mieux).
pub fn pick_encoder(listing: &str, crf: u32, w: u32, h: u32) -> Option<Encoder> {
    let has = |n: &str| listing.lines().any(|l| l.split_whitespace().nth(1) == Some(n));
    let name = ENCODERS.iter().find(|n| has(n))?;
    // débit de repli pour les encodeurs sans « crf » : ~0,1 bit par pixel et par image à 30 i/s, ajusté par la qualité demandée
    let mbps = ((w as f64 * h as f64 * 30.0 * 0.10 * 1.06f64.powi(23 - crf.min(51) as i32)) / 1e6).clamp(0.3, 60.0);
    let br = vec!["-b:v".to_string(), format!("{:.1}M", mbps)];
    let args: Vec<String> = match *name {
        "libx264" => vec!["libx264".into(), "-preset".into(), "veryfast".into(), "-crf".into(), crf.to_string()],
        "h264_nvenc" => vec!["h264_nvenc".into(), "-cq".into(), crf.to_string(), "-b:v".into(), "0".into()],
        // Media Foundation à débit fixe s'effondre en gros carrés sur une scène chargée après un plan calme (mesuré le 27/12) : on vise une qualité.
        "h264_mf" => vec!["h264_mf".into(), "-rate_control".into(), "quality".into(), "-quality".into(), mf_quality(crf).to_string()],
        // Un Mac sans encodeur matériel disponible (machine virtuelle, session distante) passe par l'encodeur logiciel d'Apple au lieu d'échouer.
        "h264_videotoolbox" => std::iter::once("h264_videotoolbox".to_string()).chain(br).chain(["-allow_sw".to_string(), "1".to_string()]).collect(),
        n => std::iter::once(n.to_string()).chain(br).collect(),
    };
    Some(Encoder { name: name.to_string(), args })
}
/// Preset « veryfast » : mesuré 2,5 fois plus rapide que « medium » sur un plan de 4 s en 1080x1920 (22,7 s contre 9,1 s), pour un fichier un peu plus gros à qualité égale.
pub(crate) fn video_encoder(crf: u32, w: u32, h: u32) -> Result<Encoder, String> {
    static LIST: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    let l = LIST.get_or_init(|| cmd("ffmpeg").args(["-hide_banner", "-encoders"]).output().map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default());
    pick_encoder(l, crf, w, h).ok_or_else(|| "Ce ffmpeg n'a aucun encodeur H.264 (x264, VideoToolbox, Media Foundation, NVENC, Quick Sync ou OpenH264) : installes-en un ou réinstalle Vaultimate.".to_string())
}
/// Pour une image à l'instant `t`, les plans d'avant et d'après ne servent à rien : ffmpeg devrait pourtant tous les décoder pour y arriver.
/// On garde le plan visible (et celui d'avant si l'instant est dans la transition qui y mène), on recale les instants, et on rend la même image.
/// Renvoie le décalage retiré (0 si rien n'a été enlevé). Prudence : si un calque, une ligne de sous-titres ou le rythme dépend d'un temps d'avant, on ne touche à rien.
fn skip_past(spec: &mut Spec) -> f64 {
    let Some(at) = spec.frame.filter(|t| t.is_finite() && *t >= 0.0) else { return 0.0 };
    if spec.listen || spec.sheet.is_some() || !spec.sheet_at.is_empty() || spec.beat.is_some() || spec.srt.as_ref().is_some_and(|t| !t.trim().is_empty()) || spec.clips.len() < 2 { return 0.0; }
    let len: Vec<f64> = spec.clips.iter().map(|c| if c.image { c.end - c.start } else { (c.end - c.start) / c.speed }).collect();
    let into = |i: usize| -> f64 { spec.clips.get(i).filter(|c| i > 0 && !c.transition.is_empty()).map(|c| c.transition_dur).unwrap_or(0.0) };
    let mut starts = Vec::with_capacity(len.len()); let mut acc = 0.0; for l in &len { starts.push(acc); acc += l; }
    let m = (0..len.len()).rev().find(|&i| starts[i] <= at + 1e-9).unwrap_or(0);
    let k = if m > 0 && at < starts[m] + into(m) { m - 1 } else { m };
    let shift = starts[k];
    if k == 0 && m + 1 == len.len() { return 0.0; }
    // un calque ou une réplique qui a commencé avant le décalage et dure encore ne peut pas être recalé sans repartir de zéro
    if spec.overlays.iter().any(|o| o.start < shift - 1e-9 && o.end > shift + 1e-9) { return 0.0; }
    if spec.subs.iter().any(|t| t.lines.iter().any(|l| l.start < shift - 1e-9 && l.end > shift + 1e-9)) { return 0.0; }
    spec.clips.truncate(m + 1); spec.clips.drain(..k);
    if let Some(c) = spec.clips.first_mut() { c.transition.clear(); c.transition_dur = 0.0; }
    spec.overlays.retain(|o| o.end > shift + 1e-9 && o.start < at + 1.0);
    for o in spec.overlays.iter_mut() { o.start -= shift; o.end -= shift; }
    for t in spec.subs.iter_mut() { t.lines.retain(|l| l.end > shift + 1e-9); for l in t.lines.iter_mut() { l.start -= shift; l.end -= shift; } }
    spec.audio.clear(); spec.duck = false;
    spec.frame = Some(at - shift);
    shift
}
/// Dossier d'une séquence d'images : `rendus/.seq-…`, rien d'autre (jamais hors du dossier du Studio).
pub fn seq_dir_ok(d: &str) -> bool {
    let d = d.replace('\\', "/");
    d.starts_with("rendus/.seq-") && d.len() < 80 && !d.contains("..") && !d.contains(':') && d.matches('/').count() == 1 && d.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_./".contains(&b))
}
/// Écrit une image de la séquence sous `f%05d.png`.
fn write_seq_frame(root: &str, dir: &str, index: u32, png: &[u8]) -> Result<(), String> {
    if !seq_dir_ok(dir) || index > 7200 || png.len() > 12_000_000 { return Err("Séquence refusée.".into()); }
    let d = Path::new(root).join(dir); std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    std::fs::write(d.join(format!("f{index:05}.png")), png).map_err(|e| e.to_string())
}
/// Une image de la séquence (PNG en base64), écrite sous `f%05d.png`.
#[tauri::command(async)]
pub fn studio_seq_put(root: String, dir: String, index: u32, png: String) -> Result<(), String> {
    if png.len() > 12_000_000 { return Err("Séquence refusée.".into()); }
    write_seq_frame(&root, &dir, index, &decode_b64(&png)?)
}
/// Une image de la séquence envoyée telle quelle (le corps est le PNG, les en-têtes donnent le dossier et le rang) : un tiers de moins à faire passer qu'en base64.
#[tauri::command(async)]
pub fn studio_seq_put_bytes(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let head = |k: &str| -> Result<String, String> { request.headers().get(k).and_then(|v| v.to_str().ok()).map(percent_decode).ok_or_else(|| format!("en-tête {k} manquant")) };
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("corps d'image attendu".into()) };
    let index: u32 = head("x-index")?.parse().map_err(|_| "rang d'image illisible".to_string())?;
    write_seq_frame(&head("x-root")?, &head("x-dir")?, index, bytes)
}
/// Fichier qui marque une séquence terminée : il contient le nombre d'images.
const SEQ_DONE: &str = ".done";
/// Une séquence est prête quand `.done` annonce ce nombre d'images et que la dernière est là : un export interrompu ne passe jamais pour complet.
pub fn seq_ready(root: &str, dir: &str, frames: u32) -> bool {
    if !seq_dir_ok(dir) || frames == 0 { return false; }
    let d = Path::new(root).join(dir);
    std::fs::read_to_string(d.join(SEQ_DONE)).ok().and_then(|t| t.trim().parse::<u32>().ok()) == Some(frames) && d.join(format!("f{:05}.png", frames - 1)).is_file()
}
#[tauri::command]
pub fn studio_seq_ready(root: String, dir: String, frames: u32) -> bool { seq_ready(&root, &dir, frames) }
/// Marque la séquence terminée (ou, si elle l'était déjà, rafraîchit sa date : la plus ancienne partira la première).
#[tauri::command(async)]
pub fn studio_seq_seal(root: String, dir: String, frames: u32) -> Result<(), String> {
    if !seq_dir_ok(&dir) || frames == 0 || frames > 7200 { return Err("Séquence refusée.".into()); }
    std::fs::write(Path::new(&root).join(&dir).join(SEQ_DONE), frames.to_string()).map_err(|e| e.to_string())
}
/// Garde les séquences d'images en réserve d'un export à l'autre, dans la limite de `max_bytes` : les inachevées partent toujours,
/// puis les plus anciennes, sauf celles de `keep` (utilisées maintenant). Rend le nombre de séquences effacées.
pub fn seq_trim(root: &str, keep: &[String], max_bytes: u64) -> Result<u32, String> {
    let rendus = Path::new(root).join("rendus");
    let Ok(read) = std::fs::read_dir(&rendus) else { return Ok(0) };
    let kept: Vec<&str> = keep.iter().map(|k| k.strip_prefix("rendus/").unwrap_or(k)).collect();
    let (mut sealed, mut removed) = (vec![], 0u32);
    for e in read.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !name.starts_with(".seq-") || !e.path().is_dir() || !seq_dir_ok(&format!("rendus/{name}")) { continue; }
        let size: u64 = std::fs::read_dir(e.path()).map(|r| r.flatten().filter_map(|f| f.metadata().ok()).map(|m| m.len()).sum()).unwrap_or(0);
        let done = e.path().join(SEQ_DONE);
        let used = kept.contains(&name.as_str());
        if !done.is_file() { if !used && std::fs::remove_dir_all(e.path()).is_ok() { removed += 1; } continue; }
        let when = done.metadata().and_then(|m| m.modified()).unwrap_or(std::time::UNIX_EPOCH);
        sealed.push((when, size, e.path(), used));
    }
    let mut total: u64 = sealed.iter().map(|x| x.1).sum();
    sealed.sort_by_key(|x| x.0);
    for (_, size, path, used) in sealed {
        if total <= max_bytes { break; }
        if used { continue; }
        if std::fs::remove_dir_all(&path).is_ok() { total = total.saturating_sub(size); removed += 1; }
    }
    Ok(removed)
}
#[tauri::command(async)]
pub fn studio_seq_trim(root: String, keep: Vec<String>, max_bytes: u64) -> Result<u32, String> { seq_trim(&root, &keep, max_bytes) }
/// Empreinte des fichiers qu'une scène 3D lit (modèle, texture, carte .hdr) : taille et date. Un fichier changé donne une autre empreinte, donc d'autres images.
#[tauri::command(async)]
pub fn studio_stamp(root: String, rels: Vec<String>) -> Vec<String> {
    rels.iter().take(8).map(|r| {
        let ok = asset_path(&root, r).map(|(p, _)| p).or_else(|_| {
            let rel = r.replace('\\', "/");
            let ext = rel.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
            if !["glb", "gltf", "obj", "stl", "fbx"].contains(&ext.as_str()) || rel.starts_with('/') || rel.contains(':') || rel.split('/').any(|p| p == ".." || p.is_empty()) { return Err(()); }
            let (real, base) = (Path::new(&root).join(&rel).canonicalize().map_err(|_| ())?, Path::new(&root).canonicalize().map_err(|_| ())?);
            if real.starts_with(&base) && real.is_file() { Ok(real) } else { Err(()) }
        });
        match ok.ok().and_then(|p| p.metadata().ok()) {
            Some(m) => format!("{}:{}", m.len(), m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis())),
            None => String::new(),
        }
    }).collect()
}
/// Efface une séquence (après l'export).
#[tauri::command(async)]
pub fn studio_seq_clear(root: String, dir: String) -> Result<(), String> {
    if !seq_dir_ok(&dir) { return Err("Séquence refusée.".into()); }
    let d = Path::new(&root).join(&dir);
    if d.is_dir() { std::fs::remove_dir_all(&d).map_err(|e| e.to_string())?; }
    Ok(())
}
/// Octets d'un modèle 3D du dossier du Studio (60 Mo au plus) pour la scène 3D de la timeline.
#[tauri::command(async)]
pub fn studio_model_read(root: String, rel: String) -> Result<tauri::ipc::Response, String> {
    let r = rel.replace('\\', "/");
    let ext = r.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    if !["glb", "gltf", "obj", "stl", "fbx"].contains(&ext.as_str()) || r.starts_with('/') || r.contains(':') || r.split('/').any(|p| p == ".." || p.is_empty()) { return Err(format!("Modèle refusé : {rel}")); }
    let p = Path::new(&root).join(&r);
    let (real, base) = (p.canonicalize().map_err(|_| format!("Modèle introuvable : {rel}"))?, Path::new(&root).canonicalize().map_err(|e| e.to_string())?);
    if !real.starts_with(&base) || !real.is_file() { return Err(format!("Modèle refusé : {rel}")); }
    if real.metadata().map(|m| m.len()).unwrap_or(0) > 60_000_000 { return Err("Modèle trop lourd (60 Mo au plus).".into()); }
    let bytes = std::fs::read(&real).map_err(|e| e.to_string())?;
    // .gltf : le JSON et les fichiers qu'il cite (.bin, textures) deviennent un seul document.
    let bytes = if ext == "gltf" { crate::gltf::inline(&bytes, real.parent().unwrap_or(&base), &base)? } else { bytes };
    Ok(tauri::ipc::Response::new(bytes))
}
/// Fichier d'habillage d'un modèle 3D : image de texture ou carte d'éclairage `.hdr`, dans le dossier du Studio, avec une taille limite par type.
pub fn asset_path(root: &str, rel: &str) -> Result<(PathBuf, u64), String> {
    let r = rel.replace('\\', "/");
    let ext = r.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let max: u64 = match ext.as_str() { "png" | "jpg" | "jpeg" | "webp" => 30_000_000, "hdr" => 80_000_000, _ => return Err(format!("Fichier refusé (image png, jpg, webp ou carte .hdr attendue) : {rel}")) };
    if r.starts_with('/') || r.contains(':') || r.split('/').any(|p| p == ".." || p.is_empty()) { return Err(format!("Chemin refusé : {rel}")); }
    let (real, base) = (Path::new(root).join(&r).canonicalize().map_err(|_| format!("Fichier introuvable : {rel}"))?, Path::new(root).canonicalize().map_err(|e| e.to_string())?);
    if !real.starts_with(&base) || !real.is_file() { return Err(format!("Chemin refusé : {rel}")); }
    Ok((real, max))
}
#[tauri::command(async)]
pub fn studio_asset_read(root: String, rel: String) -> Result<tauri::ipc::Response, String> {
    let (real, max) = asset_path(&root, &rel)?;
    if real.metadata().map(|m| m.len()).unwrap_or(0) > max { return Err(format!("Fichier trop lourd ({} Mo au plus) : {rel}", max / 1_000_000)); }
    Ok(tauri::ipc::Response::new(std::fs::read(&real).map_err(|e| e.to_string())?))
}
/// Le rendu lui-même ; `progress` reçoit la part faite (0 à 1), lue dans la sortie `-progress` de ffmpeg.
/// Les options d'entrée ffmpeg d'un plan : aplat de couleur, image tenue, saut dans une longue source.
fn add_clip_input(c: &mut Command, spec: &Spec, c0: &Clip, path: &Path) {
    if let Some(k) = &c0.color {
        c.args(["-f", "lavfi", "-i", &format!("color=c=0x{}:s={}x{}:r={}:d={}", &k[1..], spec.width, spec.height, num(spec.fps), num(c0.end - c0.start))]);
        return;
    }
    if c0.image { c.args(["-loop", "1", "-t", &num(c0.end - c0.start)]); }
    let sk = seek_of(c0); if sk > 0.0 { c.args(["-ss", &num(sk)]); }
    c.arg("-i").arg(path);
}
/// Un plan coûteux à traiter : mouvement de caméra, effets sur le rythme, étalonnage qui retouche l'image pixel par pixel (vignette, grain, netteté, stabilisation, flou de mouvement, ralenti lissé), table de couleurs, fenêtre.
/// Les plans simples (recadrage, cadre, luminosité) restent dans la passe finale : les rendre à part coûterait plus que de les traiter sur place.
fn is_heavy(spec: &Spec, c: &Clip) -> bool {
    let g = c.grade.as_ref();
    let finite = |x: f64| x.is_finite() && x > 0.0;
    !c.motion.is_empty() || (spec.beat.is_some() && !c.fx.is_empty()) || c.lut.is_some() || c.window.is_some()
        || g.is_some_and(|g| finite(g.vignette) || finite(g.grain) || finite(g.sharpen) || finite(g.stabilize) || finite(g.mblur) || (finite(g.smooth) && c.speed < 0.95))
}
/// Octets qu'occupe une image d'un plan rendu à part (brut, 4:2:0).
fn part_frame_bytes(spec: &Spec) -> u64 { spec.width as u64 * spec.height as u64 * 3 / 2 }
/// Place de disque qu'on accepte de remplir avec les plans rendus à part avant la passe finale.
const PARTS_BUDGET: u64 = 8_000_000_000;
/// Combien de plans rendre à la fois : la moitié des cœurs (chaque ffmpeg en utilise déjà plusieurs), entre 2 et 4.
fn part_workers(jobs: usize) -> usize { std::thread::available_parallelism().map_or(2, |n| n.get()).div_euclid(2).clamp(2, 4).min(jobs) }
/// Les plans à rendre à part, dans la limite de la place de disque. Vide tant que `parallel` n'est pas `true` : mesuré ici (8 fils, 1080 × 1920, mouvement + vignette), ffmpeg répartit déjà bien le travail
/// d'une seule passe, et le rendu à part ne gagne qu'environ 5 % (6 plans) en écrivant plusieurs Go sur le disque. À essayer sur une machine qui a bien plus de cœurs.
pub fn parts_to_render(spec: &Spec) -> Vec<usize> {
    if spec.parallel != Some(true) || spec.clips.len() < 2 { return vec![]; }
    let mut left = PARTS_BUDGET; let mut out = vec![];
    for (i, c) in spec.clips.iter().enumerate() {
        if !is_heavy(spec, c) { continue; }
        let need = (clip_len(c) + into_of(spec, i + 1) + 0.1) * spec.fps.max(1.0) * part_frame_bytes(spec) as f64;
        if need as u64 > left { continue; }
        left -= need as u64; out.push(i);
    }
    if out.len() < 2 { vec![] } else { out }
}
/// Rend à part, plusieurs à la fois, la chaîne vidéo de chaque plan de `todo` dans un fichier brut (Y4M : aucune perte, la cadence et la position des chromas sont notées dans l'en-tête).
/// Ni NUT ni FFV1 ne conviennent : NUT oublie où sont les chromas, et la transition en sort alors légèrement différente d'un rendu en une seule passe.
/// `report` reçoit la part faite (0 à 1). La première erreur arrête tout et revient en `Err` : l'appelant refait alors le film en une seule passe.
fn render_clips_apart(spec: &Spec, inputs: &[PathBuf], tmp: &Path, todo: &[usize], report: &mut dyn FnMut(f64)) -> Result<Vec<(usize, PathBuf)>, String> {
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    let lens: Vec<f64> = todo.iter().map(|&i| clip_len(&spec.clips[i]) + into_of(spec, i + 1)).collect();
    let weight: f64 = lens.iter().sum::<f64>().max(0.001);
    let next = AtomicUsize::new(0); let failed = AtomicBool::new(false); let finished = AtomicUsize::new(0);
    let done = std::sync::Mutex::new(vec![0.0f64; todo.len()]); let first_error = std::sync::Mutex::new(None::<String>);
    let starts = clip_starts(spec);
    let files: Vec<PathBuf> = todo.iter().map(|i| tmp.join(format!("part{i}.y4m"))).collect();
    std::thread::scope(|sc| {
        for _ in 0..part_workers(todo.len()) {
            sc.spawn(|| loop {
                let k = next.fetch_add(1, Ordering::SeqCst);
                if k >= todo.len() || failed.load(Ordering::SeqCst) { break; }
                let i = todo[k];
                let run = || -> Result<(), String> {
                    let mut c = cmd("ffmpeg");
                    c.current_dir(tmp).args(["-y", "-hide_banner", "-loglevel", "error", "-progress", "pipe:1", "-nostats"]);
                    add_clip_input(&mut c, spec, &spec.clips[i], &inputs[i]);
                    c.arg("-filter_complex").arg(format!("{};[v{i}]null[pv]", clip_video_lines(spec, i, 0, starts[i]).join(";\n")));
                    c.args(["-map", "[pv]", "-an", "-fps_mode", "passthrough", "-pix_fmt", "yuv420p", "-f", "yuv4mpegpipe"]).arg(&files[k]);
                    let mut child = c.spawn().map_err(|_| "ffmpeg introuvable : installe ffmpeg et relance Vaultimate".to_string())?;
                    let err_t = child.stderr.take().map(|mut e| std::thread::spawn(move || { use std::io::Read; let mut b = Vec::new(); let _ = e.read_to_end(&mut b); b }));
                    if let Some(so) = child.stdout.take() {
                        use std::io::BufRead;
                        for line in std::io::BufReader::new(so).lines().map_while(Result::ok) {
                            if CANCEL.load(Ordering::SeqCst) || failed.load(Ordering::SeqCst) { let _ = child.kill(); break; }
                            if let Some(v) = line.strip_prefix("out_time_us=").or_else(|| line.strip_prefix("out_time_ms=")) { if let Ok(us) = v.trim().parse::<f64>() { done.lock().unwrap()[k] = (us / 1e6).clamp(0.0, lens[k]); } }
                        }
                    }
                    let status = child.wait().map_err(|e| e.to_string())?;
                    let stderr = err_t.map(|t| t.join().unwrap_or_default()).unwrap_or_default();
                    if CANCEL.load(Ordering::SeqCst) { return Err("Rendu annulé.".into()); }
                    if !status.success() { let e = String::from_utf8_lossy(&stderr); let tail: String = e.chars().rev().take(500).collect::<Vec<_>>().into_iter().rev().collect(); return Err(format!("plan {}: {}", i + 1, tail.trim())); }
                    done.lock().unwrap()[k] = lens[k];
                    Ok(())
                };
                if let Err(e) = run() { failed.store(true, Ordering::SeqCst); first_error.lock().unwrap().get_or_insert(e); }
                finished.fetch_add(1, Ordering::SeqCst);
            });
        }
        while finished.load(Ordering::SeqCst) < todo.len() && !failed.load(Ordering::SeqCst) {
            report((done.lock().unwrap().iter().sum::<f64>() / weight).clamp(0.0, 1.0));
            std::thread::sleep(std::time::Duration::from_millis(120));
        }
    });
    if let Some(e) = first_error.lock().unwrap().take() { return Err(e); }
    report(1.0);
    Ok(todo.iter().copied().zip(files).collect())
}
fn render_fresh(root: String, spec: String, progress: &dyn Fn(f64)) -> Result<Rendered, String> {
    let mut spec: Spec = serde_json::from_str(&spec).map_err(|e| format!("Plan de rendu illisible : {e}"))?;
    check(&spec)?;
    skip_past(&mut spec);
    // Le drapeau d'annulation est global (un seul rendu à la fois dans l'app) : les tests, eux, tournent en parallèle et se le voleraient.
    #[cfg(test)]
    let _un_a_la_fois = TESTS_RENDU.lock().unwrap_or_else(|e| e.into_inner());
    CANCEL.store(false, std::sync::atomic::Ordering::SeqCst);
    let mut inputs: Vec<PathBuf> = vec![];
    for c in &spec.clips { inputs.push(if c.color.is_some() { PathBuf::new() } else { safe_join(&root, &c.src)? }); }
    // Tables de couleurs : le fichier .cube est copié dans le dossier du rendu sous un nom sans caractère à protéger (un chemin Windows dans un graphe de filtres est un piège).
    let mut lut_files: Vec<(String, PathBuf)> = vec![];
    for (i, c) in spec.clips.iter_mut().enumerate() {
        let Some(rel) = c.lut.take().filter(|l| !l.trim().is_empty()) else { continue };
        let r = rel.replace('\\', "/");
        if !r.to_ascii_lowercase().ends_with(".cube") || r.starts_with('/') || r.contains(':') || r.split('/').any(|p| p == ".." || p.is_empty()) { return Err(format!("Table de couleurs refusée : {rel} (un fichier .cube du dossier du Studio)")); }
        let from = Path::new(&root).join(&r);
        if !from.is_file() { return Err(format!("Table de couleurs introuvable : {rel}")); }
        if from.metadata().map(|m| m.len()).unwrap_or(0) > 20_000_000 { return Err(format!("Table de couleurs trop lourde : {rel}")); }
        c.lut = Some(format!("lut{i}.cube")); lut_files.push((format!("lut{i}.cube"), from));
    }
    let mut sounds: Vec<PathBuf> = vec![];
    for a in &spec.audio { sounds.push(safe_join(&root, &a.src)?); }
    // Ducking par piste : les passages parlés de la voix, mesurés sur son fichier.
    let speech: Vec<(f64, f64)> = if spec.ducking.is_some() { let mut v: Vec<(f64, f64)> = spec.audio.iter().filter(|a| a.voice).flat_map(|a| speech_intervals(&root, a)).collect(); v.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal)); v } else { vec![] };
    let out_rel = if spec.frame.is_some() || spec.listen || spec.sheet.is_some() || !spec.sheet_at.is_empty() { "rendus".to_string() } else { match &spec.folder { Some(f) => format!("exports/{f}"), None => "exports".to_string() } };
    let dir = Path::new(&root).join(&out_rel);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Dossier d'export impossible : {e}"))?;
    let tmp = dir.join(format!(".tmp-{:x}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)));
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    for (n, f) in &lut_files { std::fs::copy(f, tmp.join(n)).map_err(|e| format!("Table de couleurs illisible : {e}"))?; }
    let run = || -> Result<Rendered, String> {
        let exporting = spec.frame.is_none() && !spec.listen && spec.sheet.is_none() && spec.sheet_at.is_empty();
        // Plans lourds : rendus à part, plusieurs à la fois, puis relus par la passe finale (qui s'occupe des transitions, des calques, des sous-titres et du son).
        // Si quoi que ce soit échoue, le film est refait en une seule passe : le résultat est le même, seulement plus lent.
        let mut pre: Vec<Option<usize>> = vec![None; spec.clips.len()]; let mut part_files: Vec<PathBuf> = vec![]; let mut apart_note = String::new(); let mut share = 0.0;
        let parts = if exporting { parts_to_render(&spec) } else { vec![] };
        if !parts.is_empty() {
            let (heavy, all): (f64, f64) = (parts.iter().map(|&i| clip_len(&spec.clips[i])).sum(), spec.clips.iter().map(clip_len).sum());
            share = (0.85 * heavy / all.max(0.001)).clamp(0.0, 0.85);
            let first = spec.clips.len() + spec.overlays.len() + spec.subs.iter().filter(|t| !t.lines.is_empty()).count() + sounds.len();
            let t_apart = std::time::Instant::now();
            match render_clips_apart(&spec, &inputs, &tmp, &parts, &mut |p| progress(share * p)) {
                Ok(done) => { apart_note = format!("{} plans rendus à part en {:.1} s", done.len(), t_apart.elapsed().as_secs_f64()); for (n, (i, f)) in done.into_iter().enumerate() { pre[i] = Some(first + n); part_files.push(f); } },
                Err(e) if e == "Rendu annulé." => return Err(e),
                Err(e) => { apart_note = format!("rendu parallèle abandonné ({e}) : film refait en une seule passe"); share = 0.0; }
            }
        }
        let progress = |p: f64| progress(share + (1.0 - share) * p);
        let (mut graph, total) = filter_graph_pre(&spec, &speech, &pre);
        let audio_label = if spec.audio.is_empty() { "[acat]" } else { "[aout]" };
        if spec.listen {
            // Le son du montage se divise en deux : mesures (silences, niveau EBU R128) et courbe. La vidéo est décodée puis jetée.
            graph.push_str(&format!(";[vout]nullsink;{audio_label}asplit=2[l1][l2];[l1]silencedetect=noise=-40dB:d=0.3,ebur128=peak=true:framelog=quiet[lan];[l2]showwavespic=s=1200x240:colors=0x4aa3ff[lwv]"));
        }
        if !spec.sheet_at.is_empty() {
            // une image par instant : on retient l'image n° round(t × fps) de chaque instant (sans doublon), rangées en grille de 3 colonnes
            let mut idx: Vec<u64> = spec.sheet_at.iter().take(12).filter(|t| t.is_finite() && **t >= 0.0).map(|t| (t * spec.fps).round() as u64).collect();
            idx.sort_unstable(); idx.dedup();
            if idx.is_empty() { return Err("Aucun instant valable pour la planche.".into()); }
            let sel = idx.iter().map(|n| format!("eq(n\\,{n})")).collect::<Vec<_>>().join("+");
            graph.push_str(&format!(";[vout]select='{sel}',setpts=N/TB,scale={}:{},tile=3x{}:padding=4:color=0x808080[lsh]", spec.width, spec.height, (idx.len() + 2) / 3));
        } else if let Some(n) = spec.sheet { let n = n.clamp(3, 12) / 3 * 3; graph.push_str(&format!(";[vout]fps={:.6},scale={}:{},tile=3x{}:padding=4:color=0x808080[lsh]", n as f64 / total.max(0.1), spec.width, spec.height, n / 3)); }
        let gp = tmp.join("graph.txt"); std::fs::write(&gp, graph).map_err(|e| e.to_string())?;
        let out = free_name(&dir, &spec.name, if spec.frame.is_some() || spec.listen || spec.sheet.is_some() || !spec.sheet_at.is_empty() { "png" } else { "mp4" });
        let enc = if spec.frame.is_some() || spec.listen || spec.sheet.is_some() || !spec.sheet_at.is_empty() { Encoder { name: String::new(), args: vec![] } } else { { let crf = if spec.max_quality { spec.crf.unwrap_or(20).min(16) } else { spec.crf.unwrap_or(20) + if spec.draft { 6 } else { 0 } }; let mut e = video_encoder(crf, spec.width, spec.height)?; if spec.draft { if let Some(i) = e.args.iter().position(|a| a == "-preset") { e.args[i + 1] = "ultrafast".into(); } } if spec.max_quality && !spec.draft { if let Some(i) = e.args.iter().position(|a| a == "-preset") { e.args[i + 1] = "slow".into(); } else if e.name != "libx264" { /* encodeur système : pas de préréglage, le débit visé monte avec le crf */ } } e } };
        let add_inputs = |c: &mut Command| -> Result<(), String> {
        for (c0, p) in spec.clips.iter().zip(&inputs) { add_clip_input(c, &spec, c0, p); }
        for (k, o) in spec.overlays.iter().enumerate() {
            if o.seq_still { c.args(["-loop", "1", "-framerate", &num(spec.fps), "-t", &num(total + 0.5), "-i"]).arg(Path::new(&root).join(&o.seq_dir).join("f00000.png")); continue; }
            if o.seq > 0 { c.args(["-framerate", &num(spec.fps), "-start_number", "0", "-i"]).arg(Path::new(&root).join(&o.seq_dir).join("f%05d.png")); continue; }
            let p = tmp.join(format!("o{k}.png")); std::fs::write(&p, decode_b64(&o.png)?).map_err(|e| e.to_string())?;
            // Bande animée : une seule image lue (le filtre la répète) ; calque ordinaire : image fixe tenue tout le film.
            if o.frames > 0 { c.arg("-i").arg(&p); } else { c.args(["-loop", "1", "-framerate", &num(spec.fps), "-t", &num(total + 0.5)]).arg("-i").arg(&p); }
        }
        for (k, t) in spec.subs.iter().enumerate() {
            if t.lines.is_empty() { continue; }
            std::fs::write(tmp.join(format!("g{k}.png")), decode_b64(&t.gap)?).map_err(|e| e.to_string())?;
            let mut lines: Vec<&SubLine> = t.lines.iter().collect(); lines.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap_or(std::cmp::Ordering::Equal));
            let mut list = String::from("ffconcat version 1.0\n"); let mut cur = 0.0f64; let mut last_file = format!("g{k}.png");
            for (i, l) in lines.iter().enumerate() {
                let (a, b) = (l.start.max(cur), l.end.min(total + 0.5)); if b <= a { continue; }
                if a > cur + 0.001 { list.push_str(&format!("file 'g{k}.png'\nduration {}\n", num(a - cur))); }
                let f = format!("s{k}_{i}.png"); std::fs::write(tmp.join(&f), decode_b64(&l.png)?).map_err(|e| e.to_string())?;
                list.push_str(&format!("file '{f}'\nduration {}\n", num(b - a))); cur = b; last_file = f;
            }
            if cur < total + 0.5 { list.push_str(&format!("file 'g{k}.png'\nduration {}\n", num(total + 0.5 - cur))); last_file = format!("g{k}.png"); }
            list.push_str(&format!("file '{last_file}'\n"));
            let lp = tmp.join(format!("subs{k}.txt")); std::fs::write(&lp, list).map_err(|e| e.to_string())?;
            c.args(["-f", "concat", "-i"]).arg(&lp);
        }
        for p in &sounds { c.arg("-i").arg(p); }
            Ok(())
        };
        let mut c = cmd("ffmpeg");
        if !lut_files.is_empty() { c.current_dir(&tmp); }
        c.args(["-y", "-hide_banner", "-loglevel", if spec.listen { "info" } else { "error" }, "-progress", "pipe:1", "-nostats"]);
        add_inputs(&mut c)?;
        for f in &part_files { c.arg("-i").arg(f); }
        // Normalisation du son (export seulement) : première passe de mesure sur le seul son, la seconde est dans le graphe final.
        let mut loud_chain: Option<String> = None; let mut loud_log = String::new();
        if let (true, Some(l)) = (exporting, spec.loudness.as_ref()) {
            let mut c1 = cmd("ffmpeg");
            c1.args(["-y", "-hide_banner", "-nostats", "-loglevel", "info"]);
            add_inputs(&mut c1)?;
            let src = if spec.audio.is_empty() { "[acat]" } else { "[aout]" };
            let ag = format!("{};{src}loudnorm=I={}:TP={}:LRA=11:print_format=json[ln]", audio_only_graph(&spec, &speech), num(l.lufs), num(if l.peak == 0.0 { -1.3 } else { l.peak - 0.3 }));
            c1.arg("-filter_complex").arg(&ag).args(["-map", "[ln]", "-f", "null", "-"]);
            let o1 = c1.output().map_err(|_| "ffmpeg introuvable : installe ffmpeg et relance Vaultimate".to_string())?;
            let log1 = String::from_utf8_lossy(&o1.stderr).to_string();
            if !o1.status.success() { let tail: String = log1.chars().rev().take(500).collect::<Vec<_>>().into_iter().rev().collect(); return Err(format!("ffmpeg a échoué (mesure du son) : {}", tail.trim())); }
            match parse_loudnorm(&log1) {
                Some(m) => { loud_log = format!("son : mesuré {:.1} LUFS (crête vraie {:.1} dBTP) → cible {} LUFS, crête vraie ≤ {} dBTP", m.i, m.tp, num(l.lufs), num(if l.peak == 0.0 { -1.0 } else { l.peak })); loud_chain = Some(loudnorm_filter(l, &m)); }
                None => loud_log = "son : normalisation ignorée (son absent, silencieux ou trop court pour être mesuré)".into(),
            }
        }
        // `-filter_complex_script` n'existe plus dans ffmpeg récent : le graphe passe en argument, ou par `-/filter_complex` s'il est trop long.
        let mut graph_text = std::fs::read_to_string(&gp).map_err(|e| e.to_string())?;
        if let Some(f) = &loud_chain { graph_text.push_str(&format!(";{}{f}[aloud]", if spec.audio.is_empty() { "[acat]" } else { "[aout]" })); }
        if graph_text.len() < 24_000 { c.arg("-filter_complex").arg(&graph_text); } else { std::fs::write(&gp, &graph_text).map_err(|e| e.to_string())?; c.arg(if graph_by_slash() { "-/filter_complex" } else { "-filter_complex_script" }).arg(&gp); }
        let audio_out = if loud_chain.is_some() { "[aloud]" } else if spec.audio.is_empty() { "[acat]" } else { "[aout]" };
        if spec.listen {
            c.args(["-map", "[lwv]", "-frames:v", "1", "-update", "1"]).arg(&out).args(["-map", "[lan]", "-f", "null", "-"]);
        } else if spec.sheet.is_some() || !spec.sheet_at.is_empty() {
            c.args(["-map", "[lsh]", "-frames:v", "1", "-update", "1"]).arg(&out).args(["-map", audio_out, "-f", "null", "-"]);
        } else if let Some(at) = spec.frame {
            // Une image : le graphe complet est évalué (même rendu que l'export), l'audio part dans le vide car ffmpeg refuse une sortie non branchée.
            c.args(["-map", "[vout]", "-ss", &num(at.max(0.0)), "-frames:v", "1"]).arg(&out).args(["-map", audio_out, "-t", &num(at.max(0.0) + 0.5), "-f", "null", "-"]);
        } else {
                    c.args(["-map", "[vout]", "-map", audio_out, "-c:v"]).args(&enc.args).args(["-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", if spec.max_quality { "256k" } else { "192k" }, "-movflags", "+faststart", "-t", &num(total)]);
                    if let Some(k) = spec.comment.as_deref().filter(|k| !k.trim().is_empty()) { c.args(["-metadata", &format!("comment={}", k.replace(['\n', '\r'], " "))]); }
                    c.arg(&out);
        }
        let t0 = std::time::Instant::now();
        let mut child = c.spawn().map_err(|_| "ffmpeg introuvable : installe ffmpeg et relance Vaultimate".to_string())?;
        let err_t = child.stderr.take().map(|mut e| std::thread::spawn(move || { use std::io::Read; let mut b = Vec::new(); let _ = e.read_to_end(&mut b); b }));
        if let Some(so) = child.stdout.take() {
            use std::io::BufRead;
            for line in std::io::BufReader::new(so).lines().map_while(Result::ok) {
                if CANCEL.load(std::sync::atomic::Ordering::SeqCst) { let _ = child.kill(); break; }
                if let Some(v) = line.strip_prefix("out_time_us=").or_else(|| line.strip_prefix("out_time_ms=")) { if let Ok(us) = v.trim().parse::<f64>() { if total > 0.0 { progress((us / 1e6 / total).clamp(0.0, 1.0)); } } }
            }
        }
        let status = child.wait().map_err(|e| e.to_string())?;
        let stderr = err_t.map(|t| t.join().unwrap_or_default()).unwrap_or_default();
        let o = std::process::Output { status, stdout: Vec::new(), stderr };
        if CANCEL.swap(false, std::sync::atomic::Ordering::SeqCst) { let _ = std::fs::remove_file(&out); return Err("Rendu annulé.".into()); }
        let loud_log = if apart_note.is_empty() { loud_log } else if loud_log.is_empty() { apart_note.clone() } else { format!("{loud_log}\n{apart_note}") };
        let log = if spec.listen { let l = String::from_utf8_lossy(&o.stderr).to_string(); l.lines().filter(|x| x.contains("silence_") || x.contains("I:") || x.contains("LRA:") || x.contains("Peak:")).collect::<Vec<_>>().join("\n") } else { loud_log.clone() };
        if !o.status.success() { let e = String::from_utf8_lossy(&o.stderr); let tail: String = e.chars().rev().take(700).collect::<Vec<_>>().into_iter().rev().collect(); let _ = std::fs::remove_file(&out); return Err(format!("ffmpeg a échoué : {}", tail.trim())); }
        if let Some(t) = spec.srt.as_ref().filter(|t| !t.trim().is_empty() && t.len() < 2_000_000) { let _ = std::fs::write(out.with_extension("srt"), t); }
        Ok(Rendered { out: format!("{out_rel}/{}", out.file_name().and_then(|n| n.to_str()).unwrap_or("")), seconds: (t0.elapsed().as_secs_f64() * 10.0).round() / 10.0, log, cached: false, copy: None, copy_err: None })
    };
    let r = run(); let _ = std::fs::remove_dir_all(&tmp); r
}

#[cfg(test)]
mod tests {
    use super::*;
    fn spec(json: &str) -> Spec { serde_json::from_str(json).unwrap() }
    #[test]
    fn la_courbe_de_tons_est_bornee_et_change_l_image() {
        let c = |v: Vec<[f64; 2]>| curve_points(&Some(v));
        assert_eq!(c(vec![[0.0, 0.0], [0.5, 0.65], [1.0, 1.0]]).as_deref(), Some("0/0 0.5/0.65 1/1"));
        assert_eq!(c(vec![[1.0, 1.0], [0.0, 0.1]]).as_deref(), Some("0/0.1 1/1"), "triée");
        assert_eq!(c(vec![[0.0, 0.0], [1.0, 1.0]]), None, "droite : rien à faire");
        assert_eq!(c(vec![[0.0, 0.0], [0.0, 0.5], [1.0, 1.0]]), None, "deux entrées égales");
        assert_eq!(c(vec![[0.0, f64::NAN], [1.0, 1.0]]), None);
        assert_eq!(c(vec![[0.0, 0.0]]), None);
        assert_eq!(c(vec![[-3.0, 0.0], [9.0, 5.0]]).as_deref(), None, "bornée à 0..1 puis droite");
        let g = Grade { brightness: 0.0, contrast: 1.0, saturation: 1.0, gamma: 1.0, warmth: 0.0, vignette: 0.0, grain: 0.0, sharpen: 0.0, stabilize: 0.0, mblur: 0.0, smooth: 0.0, curve: Some(vec![[0.0, 0.0], [0.5, 0.8], [1.0, 1.0]]) };
        assert_eq!(grade_filter(&g), "curves=all='0/0 0.5/0.8 1/1'");
        if studio_tools().ffmpeg.is_none() { return; }
        let out = cmd("ffmpeg").args(["-v", "error", "-f", "lavfi", "-i", "color=c=0x808080:s=16x16:d=0.1", "-vf", &grade_filter(&g), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"]).output().unwrap();
        assert!(out.status.success() && out.stdout[0] > 0xA0, "la courbe éclaircit les tons moyens : {:?}", out.stdout.first());
    }

    #[test]
    fn une_video_de_telephone_tournee_est_mesuree_telle_qu_on_la_voit() {
        let tourne = r#"{"format":{"duration":"4"},"streams":[{"codec_type":"video","width":1920,"height":1080,"avg_frame_rate":"30/1","codec_name":"h264","side_data_list":[{"side_data_type":"Display Matrix","rotation":-90}]}]}"#;
        let p = parse_probe(tourne).unwrap();
        assert_eq!((p.width, p.height, p.rotation), (1080, 1920, 270));
        let ancienne = r#"{"format":{},"streams":[{"codec_type":"video","width":1280,"height":720,"tags":{"rotate":"180"}}]}"#;
        let q = parse_probe(ancienne).unwrap();
        assert_eq!((q.width, q.height, q.rotation), (1280, 720, 180));
    }

    #[test]
    #[cfg(unix)]
    fn lien_symbolique_vers_l_exterieur_refuse() {
        let d = std::env::temp_dir().join(format!("vh-sym-{}", std::process::id())); let out = std::env::temp_dir().join(format!("vh-sym-out-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap(); std::fs::create_dir_all(&out).unwrap(); std::fs::write(out.join("secret.png"), b"x").unwrap(); std::fs::write(d.join("ok.png"), b"x").unwrap();
        std::os::unix::fs::symlink(out.join("secret.png"), d.join("lien.png")).unwrap();
        assert!(safe_join(d.to_str().unwrap(), "ok.png").is_ok()); assert!(safe_join(d.to_str().unwrap(), "lien.png").is_err());
        assert!(crate::safe(d.to_str().unwrap(), "ok.png").is_ok()); assert!(crate::safe(d.to_str().unwrap(), "lien.png").is_err());
        std::fs::remove_dir_all(&d).ok(); std::fs::remove_dir_all(&out).ok();
    }
    #[test]
    fn chemins_bornes() {
        let d = std::env::temp_dir().join(format!("vh-studio-{}", std::process::id())); std::fs::create_dir_all(d.join("a")).unwrap(); std::fs::write(d.join("a/x.mp4"), b"x").unwrap();
        let r = d.to_str().unwrap();
        assert!(safe_join(r, "a/x.mp4").is_ok());
        for bad in ["../x.mp4", "/etc/passwd", "a/../x.mp4", "C:/x.mp4", "a/x.exe", "a/absent.mp4", "", "a//x.mp4"] { assert!(safe_join(r, bad).is_err(), "{bad}"); }
        std::fs::remove_dir_all(d).ok();
    }
    #[test]
    fn verifications_du_plan() {
        let ok = r#"{"name":"mon rendu","width":1280,"height":720,"fps":30,"clips":[{"src":"a.mp4","start":0,"end":2}]}"#;
        assert!(check(&spec(ok)).is_ok());
        for (bad, why) in [(r#"{"name":"../x","width":1280,"height":720,"fps":30,"clips":[{"src":"a.mp4","start":0,"end":2}]}"#, "nom"), (r#"{"name":"x","width":1281,"height":720,"fps":30,"clips":[{"src":"a.mp4","start":0,"end":2}]}"#, "impair"), (r#"{"name":"x","width":1280,"height":720,"fps":30,"clips":[]}"#, "vide"), (r#"{"name":"x","width":1280,"height":720,"fps":30,"clips":[{"src":"a.mp4","start":3,"end":2}]}"#, "fin"), (r#"{"name":"x","width":1280,"height":720,"fps":30,"clips":[{"src":"a.mp4","start":0,"end":2,"speed":9}]}"#, "vitesse")] { assert!(check(&spec(bad)).is_err(), "{why}"); }
    }
    #[test]
    fn graphe_de_filtres() {
        let s = spec(r#"{"name":"x","width":1280,"height":720,"fps":30,"clips":[{"src":"a.mp4","start":1,"end":3,"speed":2,"audio":true},{"src":"b.mp4","start":0,"end":4}],"overlays":[{"png":"","x":10,"y":20,"start":1,"end":3,"fade_in":0.5,"fade_out":0.5,"dy":40}]}"#);
        let (g, total) = filter_graph(&s);
        assert!((total - 5.0).abs() < 1e-9, "1 s (2 s à x2) + 4 s");
        assert!(g.contains("atempo=2") && g.contains("concat=n=2:v=1:a=1") && g.contains("fade=t=in:st=1:d=0.5:alpha=1") && g.contains("overlay=x='10':y='20+(40)*"));
        assert!(g.contains("anullsrc"), "le plan sans audio reçoit du silence");
        assert_eq!(atempo(4.0), "atempo=2,atempo=2"); assert_eq!(atempo(0.25), "atempo=0.5,atempo=0.5");
    }
    #[test]
    fn base64_aller_retour_et_image() {
        for n in 0..9usize { let v: Vec<u8> = (0..n as u8).map(|x| x.wrapping_mul(37)).collect(); let mut w = vec![0x89, b'P', b'N', b'G', 0, 0, 0, 0, 0]; w.extend(&v); assert_eq!(decode_b64(&encode_b64(&w)).unwrap(), w); }
        let d = std::env::temp_dir().join(format!("vh-img-{}", std::process::id())); std::fs::create_dir_all(&d).unwrap(); std::fs::write(d.join("a.png"), [0x89, b'P', b'N', b'G', 1, 2, 3, 4, 5]).unwrap(); std::fs::write(d.join("b.mp4"), b"x").unwrap();
        let u = studio_image(d.to_str().unwrap().into(), "a.png".into()).unwrap(); assert!(u.starts_with("data:image/png;base64,iVBORwEC"));
        assert!(studio_image(d.to_str().unwrap().into(), "b.mp4".into()).is_err()); assert!(studio_image(d.to_str().unwrap().into(), "../a.png".into()).is_err());
        std::fs::remove_dir_all(d).ok();
    }
    #[test]
    fn sonde_et_base64() {
        let p = parse_probe(r#"{"format":{"duration":"12.5","size":"1000"},"streams":[{"codec_type":"video","width":1920,"height":1080,"avg_frame_rate":"30000/1001","codec_name":"h264"},{"codec_type":"audio"}]}"#).unwrap();
        assert_eq!((p.width, p.height, p.audio, p.video), (1920, 1080, true, true)); assert!((p.fps - 29.97).abs() < 1e-9); assert_eq!(p.duration, 12.5);
        assert!(decode_b64("AAAA").is_err());
        assert_eq!(decode_b64("iVBORw0KGgo=").unwrap(), vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]);
    }
    /// Essai réel quand ffmpeg est installé (ignoré sinon) : deux plans, vitesse, titre incrusté avec fondu.
    /// Rendu d'un plan écrit par l'interface (VH_SPEC, VH_ROOT) : sert à vérifier de bout en bout les PNG réels du canvas. Ignoré par défaut.
    #[test]
    #[ignore]
    fn rendu_depuis_fichier() {
        let (Ok(spec), Ok(root)) = (std::env::var("VH_SPEC"), std::env::var("VH_ROOT")) else { return };
        let r = render(root.clone(), std::fs::read_to_string(spec).unwrap(), &|_| {}).unwrap();
        let p = studio_probe(root, r.out.clone()).unwrap(); println!("RENDU {} {}x{} {:.2}s audio={}", r.out, p.width, p.height, p.duration, p.audio);
    }
    static SERIE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    #[test]
    fn silences_vers_passages_de_voix() {
        let log = "[silencedetect] silence_start: 1.8\n[silencedetect] silence_end: 3.0 | silence_duration: 1.2\n[silencedetect] silence_start: 4.8\n";
        let s = speech_from_log(log, 6.0);
        assert_eq!(s.len(), 2); assert!((s[0].0).abs() < 1e-9 && (s[0].1 - 1.8).abs() < 1e-9 && (s[1].0 - 3.0).abs() < 1e-9 && (s[1].1 - 4.8).abs() < 1e-9, "{s:?}");
        assert_eq!(speech_from_log("", 2.0), vec![(0.0, 2.0)], "aucun silence : tout parle");
    }
    #[test]
    fn mesure_de_la_normalisation_lue() {
        let log = "blabla\n{\n\t\"input_i\" : \"-20.50\",\n\t\"input_tp\" : \"-3.10\",\n\t\"input_lra\" : \"4.00\",\n\t\"input_thresh\" : \"-31.00\",\n\t\"output_i\" : \"-14.0\",\n\t\"target_offset\" : \"0.30\"\n}\n";
        let m = parse_loudnorm(log).unwrap(); assert!((m.i + 20.5).abs() < 1e-9 && (m.tp + 3.1).abs() < 1e-9 && (m.offset - 0.3).abs() < 1e-9);
        assert!(parse_loudnorm("rien").is_none());
        let f = loudnorm_filter(&Loudness { lufs: -14.0, peak: -1.0 }, &m);
        assert!(f.contains("I=-14") && f.contains("measured_I=-20.5") && f.contains("alimiter=limit="), "{f}");
    }
    #[test]
    fn courbes_et_polynome_de_transition() {
        for c in [[0.4, 0.0, 0.2, 1.0], [0.25, 0.1, 0.25, 1.0], [0.0, 0.0, 1.0, 1.0], [0.42, 0.0, 1.0, 1.0]] {
            assert!(bezier_y(&c, 0.0).abs() < 1e-6 && (bezier_y(&c, 1.0) - 1.0).abs() < 1e-6);
            // le polynôme de degré 4 reste à moins de 0,03 de la courbe (xfade n'évalue pas une longue expression par pixel)
            let e = curve_poly(&c, "x"); assert!(e.starts_with("clip(") && !e.contains("hypot"), "{e}");
        }
        assert!(is_linear(&[0.0, 0.0, 1.0, 1.0]) && !is_linear(&[0.4, 0.0, 0.2, 1.0]));
    }
    #[test]
    fn flou_de_transition_monte_puis_redescend() {
        let c: Clip = serde_json::from_value(serde_json::json!({"src":"a.png","start":0,"end":2,"image":true,"transition":"flou","transition_dur":1.0,"transition_radius":20.0})).unwrap();
        let s = blur_steps(&c, 1.0, 3.0, 30.0);
        let sig: Vec<f64> = s.split("gblur=sigma=").skip(1).map(|x| x.split(':').next().unwrap().parse().unwrap()).collect();
        assert!(sig.len() >= 10 && sig.iter().cloned().fold(0.0, f64::max) <= 20.0 + 1e-9);
        let top = sig.iter().cloned().fold(0.0, f64::max); let mid = sig[sig.len() / 2];
        assert!(mid > top * 0.9 && sig[0] < mid && sig[sig.len() - 1] < mid, "{sig:?}");
    }
    /// Rendu réel d'un film qui emploie toutes les nouveautés : recadrage, courbe de mouvement, transition floue, fenêtre de verre,
    /// mot animé en bande, pastille de verre, ducking par la voix et normalisation (mesurée à l'écoute avec ebur128).
    #[test]
    fn version_de_ffmpeg() {
        assert_eq!(ffmpeg_major("ffmpeg version 6.1.1-3ubuntu5 Copyright"), Some(6));
        assert_eq!(ffmpeg_major("ffmpeg version n7.1.1 Copyright"), Some(7));
        assert_eq!(ffmpeg_major("ffmpeg version N-118193-g5f38c82536 Copyright"), None);
    }
    #[test]
    fn rendu_natif_si_ffmpeg() {
        let _g = SERIE.lock().unwrap_or_else(|e| e.into_inner());
        if studio_tools().ffmpeg.is_none() { return; }
        let d = std::env::temp_dir().join(format!("vh-natif-{}", std::process::id())); std::fs::create_dir_all(&d).unwrap();
        let run = |args: &[&str]| { let o = cmd("ffmpeg").args(["-y", "-loglevel", "error"]).args(args).output().unwrap(); assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr)); };
        run(&["-f", "lavfi", "-i", "testsrc2=size=640x480", "-frames:v", "1", d.join("a.png").to_str().unwrap()]);
        run(&["-f", "lavfi", "-i", "color=c=white@0.9:s=80x260:d=1,format=rgba", "-frames:v", "1", d.join("bande.png").to_str().unwrap()]);
        run(&["-f", "lavfi", "-i", "color=c=white@0.5:s=120x40:d=1,format=rgba", "-frames:v", "1", d.join("pill.png").to_str().unwrap()]);
        run(&["-f", "lavfi", "-i", "sine=f=300:d=3", "-af", "volume=enable='between(t,1.2,1.8)':volume=0", d.join("voix.wav").to_str().unwrap()]);
        run(&["-f", "lavfi", "-i", "sine=f=90:d=4", d.join("musique.wav").to_str().unwrap()]);
        let b64 = |f: &str| encode_b64(&std::fs::read(d.join(f)).unwrap());
        let json = serde_json::json!({"name":"natif","width":320,"height":240,"fps":25,"crf":30,
          "clips":[
            {"src":"a.png","start":0,"end":1.5,"image":true,"cover":true,"crop":[0.1,0.1,0.6,0.6],"motion":[{"t":0,"zoom":1,"ease":[0.4,0.0,0.2,1.0]},{"t":1,"zoom":1.3}]},
            {"src":"a.png","start":0,"end":1.5,"image":true,"transition":"flou","transition_dur":0.5,"transition_radius":8.0,"transition_curve":[0.4,0.0,0.2,1.0]},
            {"src":"a.png","start":0,"end":1.0,"image":true,"transition":"fade","transition_dur":0.3,"window":{"inset":0.08,"radius":14.0,"blur":10.0,"border_w":1.0,"border_color":"#ffffff","shadow_blur":8.0,"shadow_y":4.0,"shadow_color":"#000000"}}],
          "overlays":[
            {"png":b64("bande.png"),"x":20,"y":90,"start":0.2,"end":2.5,"frames":4,"fh":65,"step":2},
            {"png":b64("pill.png"),"x":100,"y":180,"start":0.5,"end":2.8,"glass":{"x":100,"y":180,"w":120,"h":40,"radius":10.0,"blur":6.0}}],
          "audio":[{"src":"voix.wav","at":0,"dur":3,"volume":1.0,"voice":true},{"src":"musique.wav","at":0,"dur":4,"volume":0.8}],
          "ducking":{"depth":9.0,"attack":0.05,"release":0.3,"lift":2.0},"loudness":{"lufs":-14.0,"peak":-1.0}});
        let r = render(d.to_str().unwrap().into(), json.to_string(), &|_| {}).unwrap();
        let p = studio_probe(d.to_str().unwrap().into(), r.out.clone()).unwrap();
        assert!((p.duration - 3.7).abs() < 0.3, "durée {}", p.duration); assert!(p.audio && p.width == 320);
        assert!(r.log.contains("LUFS"), "journal de la normalisation : {}", r.log);
        let outp = if Path::new(&r.out).is_absolute() { PathBuf::from(&r.out) } else { d.join(&r.out) };
        let o = cmd("ffmpeg").args(["-hide_banner", "-nostats", "-i"]).arg(&outp).args(["-af", "ebur128=peak=true", "-f", "null", "-"]).output().unwrap();
        let t = String::from_utf8_lossy(&o.stderr).to_string();
        let tail = &t[t.rfind("Integrated loudness").unwrap()..];
        let val = |k: &str| -> f64 { let i = tail.find(k).unwrap() + k.len(); tail[i..].split_whitespace().next().unwrap().parse().unwrap() };
        let (i, pk) = (val("I:"), val("Peak:"));
        assert!((i + 14.0).abs() < 1.0, "volume intégré {i} LUFS"); assert!(pk <= -1.0 + 0.1, "crête vraie {pk} dBFS");
        std::fs::remove_dir_all(d).ok();
    }
    /// Non-régression : le graphe de filtres d'un film sans réglage natif (plan écrit par le TypeScript d'avant ce lot) reste identique, caractère pour caractère.
    /// VH_RECORD=1 le réécrit (à ne faire que sciemment).
    #[test]
    fn graphe_historique_inchange() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"));
        let json = std::fs::read_to_string(dir.join("../../test/golden/rendu-historique.json")).unwrap();
        let s = spec(&json);
        check(&s).unwrap();
        let (g, total) = filter_graph(&s);
        let got = format!("{g}\n#total={}\n", num(total));
        let f = dir.join("golden/graphe-historique.txt");
        if std::env::var("VH_RECORD").as_deref() == Ok("1") || !f.exists() { std::fs::create_dir_all(f.parent().unwrap()).unwrap(); std::fs::write(&f, &got).unwrap(); return; }
        assert_eq!(got, std::fs::read_to_string(&f).unwrap().replace("\r\n", "\n"));
    }
    #[test]
    fn mouvements_et_transitions() {
        let s = spec(r##"{"name":"x","width":320,"height":240,"fps":25,"clips":[{"color":"#ff0000","start":0,"end":1,"image":true,"motion":[{"t":0,"zoom":1},{"t":0.5,"zoom":1.4,"x":1},{"t":1,"zoom":1.2,"rot":3}]},{"color":"#00ff00","start":0,"end":1,"image":true,"transition":"circleopen","transition_dur":0.4},{"color":"#0000ff","start":0,"end":1,"image":true}]}"##);
        check(&s).unwrap();
        let (g, total) = filter_graph(&s);
        assert!((total - 3.0).abs() < 1e-9, "les transitions ne raccourcissent pas la vidéo");
        assert!(g.contains("perspective=") && g.contains("xfade=transition=circleopen:duration=0.4:offset=1") && g.contains("tpad=stop_mode=clone:stop_duration=0.4"));
        let bad = spec(r##"{"name":"x","width":320,"height":240,"fps":25,"clips":[{"color":"#ff0000","start":0,"end":1,"image":true,"transition":"fade,movie=x","transition_dur":0.4}]}"##);
        assert!(check(&bad).is_err());
    }
    #[test]
    fn rendu_mouvements_si_ffmpeg() {
        let _g = SERIE.lock().unwrap_or_else(|e| e.into_inner());
        if studio_tools().ffmpeg.is_none() { return; }
        let d = std::env::temp_dir().join(format!("vh-move-{}", std::process::id())); std::fs::create_dir_all(&d).unwrap();
        let o = cmd("ffmpeg").args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=640x480", "-frames:v", "1"]).arg(d.join("a.png")).output().unwrap(); assert!(o.status.success());
        let json = serde_json::json!({"name":"mouvements","width":320,"height":240,"fps":25,"crf":30,"clips":[
            {"src":"a.png","start":0,"end":1.2,"image":true,"cover":true,"motion":[{"t":0,"zoom":1},{"t":0.4,"zoom":1.5,"x":-1},{"t":1,"zoom":1.2,"y":1,"rot":4}]},
            {"src":"a.png","start":0,"end":1.0,"image":true,"transition":"slideleft","transition_dur":0.5,"motion":[{"t":0,"zoom":1.3},{"t":1,"zoom":1}]},
            {"color":"#123456","start":0,"end":0.8,"image":true}]});
        let r = render(d.to_str().unwrap().into(), json.to_string(), &|_| {}).unwrap();
        let p = studio_probe(d.to_str().unwrap().into(), r.out.clone()).unwrap();
        assert!((p.duration - 3.0).abs() < 0.25, "1,2 + 1 + 0,8 s : {}", p.duration);
        std::fs::remove_dir_all(d).ok();
    }
    #[test]
    fn annulation_du_rendu() {
        let _g = SERIE.lock().unwrap_or_else(|e| e.into_inner());
        if studio_tools().ffmpeg.is_none() { return; }
        let d = std::env::temp_dir().join(format!("vh-cancel-{}", std::process::id())); std::fs::create_dir_all(&d).unwrap();
        let o = cmd("ffmpeg").args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=30:duration=90", "-f", "lavfi", "-i", "sine=duration=90", "-shortest", "-pix_fmt", "yuv420p"]).arg(d.join("long.mp4")).output().unwrap(); assert!(o.status.success());
        let spec = serde_json::json!({"name":"long","width":1280,"height":720,"fps":30,"clips":[{"src":"long.mp4","start":0,"end":90,"audio":true,"speed":1.0}]});
        let e = render(d.to_str().unwrap().into(), spec.to_string(), &|_| studio_cancel()).unwrap_err(); assert_eq!(e, "Rendu annulé.");
        let left: Vec<String> = std::fs::read_dir(d.join("exports")).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().to_string()).collect(); assert!(left.is_empty(), "rien ne reste : {left:?}");
        std::fs::remove_dir_all(d).ok();
    }
    #[test]
    fn rendu_reel_si_ffmpeg() {
        let _g = SERIE.lock().unwrap_or_else(|e| e.into_inner());
        if studio_tools().ffmpeg.is_none() { return; }
        let d = std::env::temp_dir().join(format!("vh-render-{}", std::process::id())); std::fs::create_dir_all(&d).unwrap();
        let mk = |name: &str, args: &[&str]| { let o = cmd("ffmpeg").args(["-y", "-loglevel", "error"]).args(args).arg(d.join(name)).output().unwrap(); assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr)); };
        mk("a.mp4", &["-f", "lavfi", "-i", "testsrc=size=640x360:rate=25:duration=3", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-shortest", "-pix_fmt", "yuv420p"]);
        mk("b.mp4", &["-f", "lavfi", "-i", "testsrc2=size=320x240:rate=30:duration=3", "-pix_fmt", "yuv420p"]);
        mk("t.png", &["-f", "lavfi", "-i", "color=c=red@0.8:s=200x60,format=rgba", "-frames:v", "1"]);
        let png = std::fs::read(d.join("t.png")).unwrap();
        let b64 = encode_b64(&png);
        let spec = serde_json::json!({"name":"essai","width":640,"height":360,"fps":25,"crf":28,"clips":[{"src":"a.mp4","start":0.5,"end":2.5,"audio":true,"speed":1.0},{"src":"b.mp4","start":0,"end":2,"speed":2.0}],"overlays":[{"png":b64.clone(),"x":20,"y":280,"start":0.5,"end":2.5,"fade_in":0.4,"fade_out":0.4,"dy":30}],"subs":[{"y":300,"gap":b64.clone(),"lines":[{"png":b64.clone(),"start":0.2,"end":1.0},{"png":b64.clone(),"start":1.5,"end":2.9}]}]});
        let seen = std::cell::Cell::new(0.0f64); let r = render(d.to_str().unwrap().into(), spec.to_string(), &|p| seen.set(seen.get().max(p))).unwrap(); assert!(seen.get() > 0.8 && seen.get() <= 1.0, "progression lue dans ffmpeg : {}", seen.get());
        assert_eq!(r.out, "exports/essai.mp4");
        let p = studio_probe(d.to_str().unwrap().into(), r.out.clone()).unwrap();
        assert_eq!((p.width, p.height, p.audio), (640, 360, true)); assert!((p.duration - 3.0).abs() < 0.3, "2 s + 1 s : {}", p.duration);
        let r2 = render(d.to_str().unwrap().into(), spec.to_string(), &|_| {}).unwrap(); assert_eq!(r2.out, "exports/essai-2.mp4", "jamais d'écrasement");
        assert!(!std::fs::read_dir(d.join("exports")).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().starts_with(".tmp")), "temporaires supprimés");
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn ecoute_du_montage() {
        if studio_tools().ffmpeg.is_none() { return; }
        let d = std::env::temp_dir().join(format!("vh-listen-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap();
        // 1 s de son, puis le plan dure 3 s : 2 s de silence à la fin.
        let o = cmd("ffmpeg").args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=f=440:d=1"]).arg(d.join("s.wav")).output().unwrap(); assert!(o.status.success());
        let sp = r##"{"name":"ecoute","width":160,"height":90,"fps":10,"listen":true,"clips":[{"src":"","color":"#112233","start":0,"end":3,"speed":1,"volume":0,"audio":false,"image":true,"motion":[],"transition":"","transition_dur":0,"cover":false}],"audio":[{"src":"s.wav","at":0,"from":0,"dur":1,"volume":1}]}"##;
        let r = render(d.to_str().unwrap().to_string(), sp.to_string(), &|_| {}).unwrap();
        assert_eq!(r.out, "rendus/ecoute.png");
        assert!(d.join(&r.out).metadata().unwrap().len() > 100, "courbe écrite");
        assert!(r.log.contains("silence_start") && r.log.contains("I:") && r.log.contains("Peak:"), "journal : {}", r.log);
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn reference_deposee_sans_ecraser_ni_sortir_du_dossier() {
        let d = std::env::temp_dir().join(format!("va-refs-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap();
        let root = d.to_str().unwrap();
        assert_eq!(keep_reference(root, "pub.MP4", b"a").unwrap(), "medias/references/pub.mp4");
        assert_eq!(keep_reference(root, "pub.mp4", b"b").unwrap(), "medias/references/pub-2.mp4");
        assert_eq!(keep_reference(root, "../../dehors.png", b"c").unwrap(), "medias/references/dehors.png");
        assert!(keep_reference(root, "script.exe", b"x").is_err());
        assert!(keep_reference(root, ".png", b"x").is_err());
        assert!(keep_reference(root, "vide.png", b"").is_err());
        assert_eq!(std::fs::read(d.join("medias/references/pub.mp4")).unwrap(), b"a");
        assert_eq!(percent_decode("pub%20%C3%A9t%C3%A9.mp4"), "pub été.mp4");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn analyse_d_une_reference() {
        if studio_tools().ffmpeg.is_none() { return; }
        let d = std::env::temp_dir().join(format!("vh-ana-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap();
        let o = cmd("ffmpeg").args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=red:s=160x90:d=2:r=10", "-f", "lavfi", "-i", "color=c=blue:s=160x90:d=3:r=10", "-f", "lavfi", "-i", "sine=f=440:d=1", "-f", "lavfi", "-i", "anullsrc=d=4", "-filter_complex", "[0][1]concat=n=2:v=1:a=0[v];[2][3]concat=n=2:v=0:a=1[a]", "-map", "[v]", "-map", "[a]",   "-c:a", "aac", "-shortest"]).arg(d.join("ref.mp4")).output().unwrap(); assert!(o.status.success());
        let o = cmd("ffmpeg").args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=green:s=160x90:d=1:r=10"]).arg(d.join("muet.mp4")).output().unwrap(); assert!(o.status.success());
        let a = studio_analyse(d.to_str().unwrap().into(), "ref.mp4".into(), None).unwrap();
        assert!(a.log.contains("pts_time:2"), "coupe à 2 s : {}", a.log); assert!(a.log.contains("silence_start") && a.log.contains("I:"), "{}", a.log);
        assert_eq!((a.probe.width, a.probe.height), (160, 90));
        let look = a.look.as_ref().expect("look mesuré"); assert_eq!(look.jumps, 1, "rouge puis bleu : un saut"); assert_eq!(look.palette.len(), 2, "{:?}", look.palette);
        assert!(look.palette.iter().any(|c| c.hex.starts_with("#e") || c.hex.starts_with("#f")) && look.palette.iter().any(|c| c.hex.ends_with("f8") || c.hex.ends_with("e8")), "{:?}", look.palette);
        assert!(a.tempo.is_none(), "silence : pas de tempo");
        let strict = studio_analyse(d.to_str().unwrap().into(), "ref.mp4".into(), Some(0.9)).unwrap(); assert!(!strict.log.contains("pts_time:2"), "seuil plafonné à 0,6 : cette coupe (même luminosité) n'est plus vue");
        let loose = studio_analyse(d.to_str().unwrap().into(), "ref.mp4".into(), Some(0.1)).unwrap(); assert!(loose.log.contains("pts_time:2"), "seuil à 0,1 : vue");
        let m = studio_analyse(d.to_str().unwrap().into(), "muet.mp4".into(), None).unwrap();
        assert!(!m.probe.audio && !m.log.contains("LUFS"), "film muet : pas de niveau sonore");
        assert!(studio_analyse(d.to_str().unwrap().into(), "../x.mp4".into(), None).is_err());
        let board = studio_board(d.to_str().unwrap().into(), "ref.mp4".into()).expect("planche d'une vidéo");
        assert!(board.starts_with("data:image/jpeg;base64,/9j/"), "{}", &board[..40.min(board.len())]);
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn la_copie_dans_telechargements_n_ecrase_jamais() {
        let d = std::env::temp_dir().join(format!("vh-copie-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("src")).unwrap();
        std::fs::write(d.join("src/film.mp4"), b"un").unwrap();
        let dest = d.join("Downloads/Vaultimate");
        let a = copy_unique(&d.join("src/film.mp4"), &dest).unwrap();
        std::fs::write(d.join("src/film.mp4"), b"deux").unwrap();
        let b = copy_unique(&d.join("src/film.mp4"), &dest).unwrap();
        assert_eq!(a.file_name().unwrap(), "film.mp4");
        assert_eq!(b.file_name().unwrap(), "film 2.mp4");
        assert_eq!(std::fs::read(&a).unwrap(), b"un");
        assert_eq!(std::fs::read(&b).unwrap(), b"deux");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn memoire_des_rendus_d_observation() {
        if studio_tools().ffmpeg.is_none() { return; }
        let d = std::env::temp_dir().join(format!("vh-cache-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap();
        let mk = |c: &str| assert!(cmd("ffmpeg").args(["-y", "-v", "error", "-f", "lavfi", "-i", &format!("color=c={c}:s=160x90:d=2:r=10"),   "-pix_fmt", "yuv420p"]).arg(d.join("a.mp4")).status().unwrap().success());
        mk("red");
        let root = d.to_string_lossy().to_string();
        let sp = |t: f64| format!(r##"{{"name":"mem","width":160,"height":90,"fps":10,"frame":{t},"clips":[{{"src":"a.mp4","start":0,"end":2,"speed":1,"volume":0,"audio":false,"image":false,"motion":[],"transition":"","transition_dur":0,"cover":false}}]}}"##);
        let a = render(root.clone(), sp(0.5), &|_| {}).unwrap(); assert!(!a.cached);
        let b = render(root.clone(), sp(0.5), &|_| {}).unwrap(); assert!(b.cached && b.out == a.out && b.seconds == 0.0, "même demande : même image sans ffmpeg");
        let c = render(root.clone(), sp(1.0), &|_| {}).unwrap(); assert!(!c.cached && c.out != a.out, "autre instant : nouveau rendu");
        std::thread::sleep(std::time::Duration::from_millis(30)); mk("blue");
        let e = render(root.clone(), sp(0.5), &|_| {}).unwrap(); assert!(!e.cached, "source modifiée : nouveau rendu");
        std::fs::remove_file(d.join(&e.out)).unwrap();
        assert!(!render(root.clone(), sp(0.5), &|_| {}).unwrap().cached, "image effacée : nouveau rendu");
        std::fs::remove_dir_all(d).ok();
    }
    #[test]
    fn image_sans_decoder_les_plans_d_avant() {
        if studio_tools().ffmpeg.is_none() { return; }
        let d = std::env::temp_dir().join(format!("vh-skip-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap();
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=white:s=20x20", "-frames:v", "1"]).arg(d.join("w.png")).status().unwrap().success());
        let b64 = encode_b64(&std::fs::read(d.join("w.png")).unwrap());
        let clip = |c: &str, tr: &str| format!(r##"{{"src":"","color":"{c}","start":0,"end":2,"speed":1,"volume":0,"audio":false,"image":true,"motion":[],"transition":"{tr}","transition_dur":{},"cover":false}}"##, if tr.is_empty() { 0.0 } else { 0.5 });
        let spec = |at: f64, ov: &str| format!(r##"{{"name":"s","width":160,"height":90,"fps":10,"frame":{at},"clips":[{},{},{},{}],"overlays":[{ov}]}}"##, clip("#ff0000", ""), clip("#00ff00", "fade"), clip("#0000ff", ""), clip("#ffff00", ""));
        // décalages : un plan visible → on garde lui seul ; dans une transition → aussi le précédent ; le tout premier plan → rien d'avant
        let mut s0: Spec = serde_json::from_str(&spec(5.0, "")).unwrap(); assert_eq!(skip_past(&mut s0), 4.0); assert_eq!(s0.clips.len(), 1); assert_eq!(s0.frame, Some(1.0));
        let mut s1: Spec = serde_json::from_str(&spec(2.2, "")).unwrap(); assert_eq!(skip_past(&mut s1), 0.0, "transition vers le plan 2 : le plan 1 et le 2 servent, le plan 1 est le premier"); assert_eq!(s1.clips.len(), 2);
        let mut s2: Spec = serde_json::from_str(&spec(4.2, "")).unwrap(); skip_past(&mut s2); assert_eq!(s2.clips.len(), 1); assert!(s2.clips[0].transition.is_empty());
        let long = format!(r##"{{"png":"{b64}","x":10,"y":10,"start":0,"end":6}}"##);
        let mut s3: Spec = serde_json::from_str(&spec(5.0, &long)).unwrap(); assert_eq!(skip_past(&mut s3), 0.0, "un calque commencé avant : on ne touche à rien");
        let late = format!(r##"{{"png":"{b64}","x":10,"y":10,"start":4,"end":7}}"##);
        let mut s4: Spec = serde_json::from_str(&spec(5.0, &late)).unwrap(); skip_past(&mut s4); assert_eq!(s4.overlays[0].start, 0.0); assert_eq!(s4.overlays[0].end, 3.0);
        // et les images obtenues sont les bonnes
        let root = d.to_string_lossy().to_string();
        let pix = |at: f64, ov: &str| -> (u8, u8, u8) { let r = render(root.clone(), spec(at, ov), &|_| {}).unwrap(); let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(d.join(&r.out)).args(["-vf", "crop=1:1:80:60", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).output().unwrap(); (o.stdout[0], o.stdout[1], o.stdout[2]) };
        let c = |p: (u8, u8, u8)| (p.0 > 200, p.1 > 200, p.2 > 200);
        assert_eq!(c(pix(1.0, "")), (true, false, false)); assert_eq!(c(pix(3.0, "")), (false, true, false)); assert_eq!(c(pix(5.0, "")), (false, false, true)); assert_eq!(c(pix(7.0, "")), (true, true, false));
        let mid = pix(2.25, ""); assert!(mid.0 > 60 && mid.1 > 60 && mid.0 < 220 && mid.1 < 220, "au milieu du fondu rouge → vert : {mid:?}");
        let w = |at: f64, ov: &str| { let r = render(root.clone(), spec(at, ov), &|_| {}).unwrap(); let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(d.join(&r.out)).args(["-vf", "crop=1:1:15:15", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).output().unwrap(); (o.stdout[0], o.stdout[1], o.stdout[2]) };
        assert_eq!(c(w(5.0, &late)), (true, true, true), "calque recalé : blanc à 5 s");
        assert_eq!(c(w(3.0, &late)), (false, true, false), "pas encore commencé à 3 s");
        std::fs::remove_dir_all(d).ok();
    }
    #[test]
    fn source_en_niveaux_complets_garde_sa_luminosite() {
        if studio_tools().ffmpeg.is_none() { return; }
        let d = std::env::temp_dir().join(format!("vh-niveaux-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap();
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x404040:s=64x64:r=10:d=1", "-vf", "scale=out_range=pc,format=yuvj420p", "-c:v", "mjpeg", "-q:v", "2"]).arg(d.join("plein.avi")).status().unwrap().success());
        for cover in [true, false] {
            let spec = format!(r##"{{"name":"s","width":64,"height":64,"fps":10,"frame":0.5,"clips":[{{"src":"plein.avi","start":0,"end":1,"speed":1,"volume":0,"audio":false,"image":false,"motion":[],"transition":"","transition_dur":0,"cover":{cover}}}],"overlays":[]}}"##);
            let r = render(d.to_string_lossy().to_string(), spec, &|_| {}).unwrap();
            let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(d.join(&r.out)).args(["-vf", "crop=1:1:30:30", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).output().unwrap();
            assert!((o.stdout[0] as i32 - 64).abs() <= 3, "gris 64 attendu, {} obtenu (cover {cover})", o.stdout[0]);
        }
        std::fs::remove_dir_all(d).ok();
    }
    #[test]
    fn choix_de_l_encodeur() {
        let l = |names: &[&str]| names.iter().map(|n| format!(" V....D {n}  desc")).collect::<Vec<_>>().join("\n");
        let e = pick_encoder(&l(&["h264_mf", "libx264"]), 20, 1080, 1920).unwrap(); assert_eq!(e.name, "libx264"); assert!(e.args.contains(&"-crf".to_string()));
        let e = pick_encoder(&l(&["mpeg4", "h264_mf", "libopenh264"]), 20, 1080, 1920).unwrap(); assert_eq!(e.name, "h264_mf"); assert_eq!(e.args[1..], ["-rate_control", "quality", "-quality", "87"], "jamais de débit fixe");
        assert_eq!((mf_quality(21), mf_quality(16), mf_quality(0), mf_quality(51)), (85, 95, 100, 40));
        let hi = pick_encoder(&l(&["libopenh264"]), 14, 1080, 1920).unwrap(); let lo = pick_encoder(&l(&["libopenh264"]), 28, 1080, 1920).unwrap();
        let mb = |e: &Encoder| e.args[2].trim_end_matches('M').parse::<f64>().unwrap(); assert!(mb(&hi) > mb(&lo) && mb(&lo) >= 1.0 && mb(&hi) <= 60.0, "{} {}", mb(&hi), mb(&lo));
        let e = pick_encoder(&l(&["h264_videotoolbox"]), 20, 1080, 1920).unwrap(); assert_eq!(e.args[3..], ["-allow_sw", "1"]);
        assert!(pick_encoder(&l(&["mpeg4", "libx264rgb"]), 20, 640, 360).is_none(), "libx264rgb n'est pas libx264");
        assert!(pick_encoder("", 20, 640, 360).is_none());
    }
    #[test]
    fn programme_livre_avant_celui_du_systeme() {
        let d = std::env::temp_dir().join(format!("vh-bin-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap();
        let dirs = [None, Some(d.clone())];
        assert!(bundled_in(&dirs, "tesseract").is_none(), "seuls ffmpeg et ffprobe sont livrés");
        assert!(bundled_in(&dirs, "ffmpeg").is_none(), "dossier vide : retour au système");
        let n = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" }; std::fs::write(d.join(n), b"x").unwrap();
        assert_eq!(bundled_in(&dirs, "ffmpeg"), Some(d.join(n)));
        assert!(bundled_in(&dirs, "ffprobe").is_none());
        std::fs::remove_dir_all(d).ok();
    }
    #[test]
    fn planche_contact() {
        if studio_tools().ffmpeg.is_none() { return; }
        let d = std::env::temp_dir().join(format!("vh-sheet-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap();
        let clip = |c: &str| format!(r##"{{"src":"","color":"{c}","start":0,"end":3,"speed":1,"volume":0,"audio":false,"image":true,"motion":[],"transition":"","transition_dur":0,"cover":false}}"##);
        let sp = format!(r##"{{"name":"planche","width":160,"height":90,"fps":10,"sheet":6,"clips":[{},{}]}}"##, clip("#ff0000"), clip("#0000ff"));
        let r = render(d.to_str().unwrap().to_string(), sp, &|_| {}).unwrap();
        assert_eq!(r.out, "rendus/planche.png");
        let px = |x: u32, y: u32| { let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(d.join(&r.out)).args(["-vf", &format!("crop=1:1:{x}:{y}"), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).output().unwrap(); o.stdout[..3].to_vec() };
        let p = cmd("ffprobe").args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0"]).arg(d.join(&r.out)).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&p.stdout).trim(), "488,184", "3 colonnes x 2 lignes de 160x90, séparées de 4 px");
        let a = px(12, 12); let b = px(12, 110); let c = px(344, 110);
        assert!(a[0] > 200 && a[2] < 50, "1re image rouge {a:?}"); assert!(b[2] > 200 && b[0] < 50, "4e image (à 3 s) bleue {b:?}"); assert!(c[2] > 200 && c[0] < 50, "6e image bleue {c:?}");
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn une_image_a_un_instant() {
        if studio_tools().ffmpeg.is_none() { return; }
        let d = std::env::temp_dir().join(format!("vh-frame-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap();
        let clip = |c: &str| format!(r##"{{"src":"","color":"{c}","start":0,"end":2,"speed":1,"volume":0,"audio":false,"image":true,"motion":[],"transition":"","transition_dur":0,"cover":false}}"##);
        let sp = |t: f64| format!(r##"{{"name":"vue","width":320,"height":180,"fps":10,"frame":{t},"clips":[{},{}]}}"##, clip("#ff0000"), clip("#0000ff"));
        let pixel = |rel: &str| { let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(d.join(rel)).args(["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).output().unwrap(); o.stdout[..3].to_vec() };
        let r = render(d.to_str().unwrap().to_string(), sp(0.5), &|_| {}).unwrap();
        assert_eq!(r.out, "rendus/vue.png");
        let p = pixel(&r.out); assert!(p[0] > 200 && p[2] < 50, "à 0,5 s : le plan rouge {p:?}");
        let r2 = render(d.to_str().unwrap().to_string(), sp(3.0), &|_| {}).unwrap();
        assert_eq!(r2.out, "rendus/vue-2.png");
        let p = pixel(&r2.out); assert!(p[2] > 200 && p[0] < 50, "à 3 s : le plan bleu {p:?}");
        assert!(!d.join("rendu").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn la_musique_baisse_sous_la_voix() {
        let dir = std::env::temp_dir().join(format!("duck{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        let ff = |a: &[&str]| assert!(std::process::Command::new("ffmpeg").args(["-v", "error", "-y"]).args(a).current_dir(&dir).status().unwrap().success());
        // « voix » : 2 s de sinus puis 2 s de silence ; musique : sinus continu de 4 s
        ff(&["-f", "lavfi", "-i", "color=c=blue:s=160x90:d=4:r=10", "-f", "lavfi", "-i", "sine=f=300:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=2", "-filter_complex", "[1:a]aformat=channel_layouts=stereo,aresample=48000[a];[a][2:a]concat=n=2:v=0:a=1[o]", "-map", "0:v", "-map", "[o]", "-t", "4", "v.mp4"]);
        ff(&["-f", "lavfi", "-i", "sine=f=800:d=4", "m.wav"]);
        let sp = |duck: bool| format!(r##"{{"name":"d{duck}","width":160,"height":90,"fps":10,"listen":true,"duck":{duck},"clips":[{{"src":"v.mp4","start":0,"end":4,"speed":1,"volume":1,"audio":true,"image":false,"motion":[],"transition":"","transition_dur":0,"cover":false}}],"audio":[{{"src":"m.wav","at":0,"from":0,"dur":4,"volume":1}}]}}"##);
        let root = dir.to_string_lossy().to_string();
        let level = |duck: bool| -> f64 { let log = render(root.clone(), sp(duck), &|_| {}).unwrap().log; log.lines().filter(|l| l.contains("I:") && l.contains("LUFS")).last().and_then(|l| l.split_whitespace().nth(1)).and_then(|x| x.parse().ok()).expect("niveau sonore") };
        let (sans, avec) = (level(false), level(true));
        assert!(avec < sans - 0.5, "la musique doit baisser sous la voix : {sans} LUFS sans, {avec} avec");
    }

    #[test]
    fn stabilisation_flou_et_ralenti_lisse_passent_dans_ffmpeg() {
        if studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("stab{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=160x90:d=2:r=10", "-pix_fmt", "yuv420p", "src.mp4"]).current_dir(&dir).status().unwrap().success());
        let root = dir.to_string_lossy().to_string();
        let g = Grade { brightness: 0.0, contrast: 1.0, saturation: 1.0, gamma: 1.0, warmth: 0.0, vignette: 0.0, grain: 0.0, sharpen: 0.0, stabilize: 1.0, mblur: 1.0, smooth: 1.0, curve: None };
        assert!(stabilize_filter(&g).starts_with("deshake=rx=48:ry=48"), "{}", stabilize_filter(&g));
        assert_eq!(mblur_filter(&g), "tmix=frames=4");
        assert!(smooth_filter(&g, 0.5, "10").unwrap().starts_with("minterpolate=fps=10"));
        assert!(smooth_filter(&g, 1.0, "10").is_none(), "pas de lissage sur un plan non ralenti");
        assert_eq!(stabilize_filter(&Grade { stabilize: f64::NAN, ..g.clone() }), "");
        let spec = r##"{"name":"s","width":160,"height":90,"fps":10,"clips":[{"src":"src.mp4","start":0,"end":1,"speed":0.5,"volume":0,"audio":false,"motion":[{"t":0,"zoom":1},{"t":1,"zoom":1.3}],"grade":{"stabilize":1.0,"mblur":1.0,"smooth":1.0}}]}"##;
        let r = render(root.clone(), spec.to_string(), &|_| {}).unwrap();
        let size = std::fs::metadata(std::path::Path::new(&root).join(&r.out)).unwrap().len();
        assert!(size > 500, "fichier rendu : {size} octets");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn voix_nettoyee_passe_dans_ffmpeg() {
        if studio_tools().ffmpeg.is_none() { return; }
        assert_eq!(voice_clean(0.0), "");
        assert!(voice_clean(1.0).starts_with("highpass=f=80,afftdn=nr=24:nf=-40,acompressor"), "{}", voice_clean(1.0));
        assert_eq!(voice_clean(f64::NAN), "");
        let dir = std::env::temp_dir().join(format!("voix{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=160x90:d=2:r=10", "-f", "lavfi", "-i", "sine=f=300:d=2", "-shortest", "-pix_fmt", "yuv420p", "-c:a", "aac", "src.mp4"]).current_dir(&dir).status().unwrap().success());
        let root = dir.to_string_lossy().to_string();
        let spec = r##"{"name":"v","width":160,"height":90,"fps":10,"clips":[{"src":"src.mp4","start":0,"end":1.5,"speed":1,"volume":1,"audio":true,"clean":1.0}]}"##;
        let r = render(root.clone(), spec.to_string(), &|_| {}).unwrap();
        assert!(std::fs::metadata(std::path::Path::new(&root).join(&r.out)).unwrap().len() > 500);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Une image rendue, réduite à 2 × 2 pixels (moyenne de chaque quart) : de quoi voir qu'un réglage a changé l'image, sans dépendre d'un pixel près.
    fn quarts(root: &str, spec: &str) -> Vec<i32> {
        let r = render(root.to_string(), spec.to_string(), &|_| {}).unwrap();
        let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(std::path::Path::new(root).join(&r.out)).args(["-vf", "scale=2:2:flags=area", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).output().unwrap();
        o.stdout.iter().map(|b| *b as i32).collect()
    }

    /// Non-régression visuelle : des scènes de référence rendues vraiment, comparées à `golden/rendu-visuel.json` (tolérance de 10 sur 255 par quart).
    /// `VH_RECORD=1` réécrit la référence (à ne faire que sciemment, après avoir regardé l'image).
    #[test]
    fn non_regression_visuelle() {
        if studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("visu{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        let root = dir.to_string_lossy().to_string();
        let scene = |clip: &str| format!(r##"{{"name":"v","width":160,"height":90,"fps":10,"frame":0.5,"clips":[{{"src":"","color":"#3366aa","start":0,"end":1,"speed":1,"volume":0,"audio":false,"image":true,{clip}}}]}}"##);
        let scenes: Vec<(&str, String)> = vec![
            ("uni", scene(r#""motion":[]"#)),
            ("vignette", scene(r#""motion":[],"grade":{"vignette":1.0}"#)),
            ("chaud-contraste", scene(r#""motion":[],"grade":{"warmth":0.8,"contrast":1.3}"#)),
            ("noir-blanc", scene(r#""motion":[],"grade":{"saturation":0.0}"#)),
        ];
        let now: std::collections::BTreeMap<String, Vec<i32>> = scenes.iter().map(|(n, s)| (n.to_string(), quarts(&root, s))).collect();
        let gold = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("golden/rendu-visuel.json");
        let _ = std::fs::remove_dir_all(&dir);
        if std::env::var("VH_RECORD").is_ok() || !gold.exists() {
            std::fs::write(&gold, serde_json::to_string_pretty(&now).unwrap() + "\n").unwrap();
            return;
        }
        let before: std::collections::BTreeMap<String, Vec<i32>> = serde_json::from_str(&std::fs::read_to_string(&gold).unwrap()).unwrap();
        for (name, v) in &now {
            let b = before.get(name).unwrap_or_else(|| panic!("scène « {name} » absente de la référence (VH_RECORD=1)"));
            assert_eq!(v.len(), b.len(), "{name}");
            for (i, (x, y)) in v.iter().zip(b).enumerate() { assert!((x - y).abs() <= 10, "scène « {name} » : valeur {i} = {x}, référence {y} : l'image a changé"); }
        }
        // et les réglages changent bien l'image : la vignette assombrit les coins, le noir et blanc égalise les canaux
        let q = |n: &str| now.get(n).unwrap();
        assert!(q("vignette").iter().sum::<i32>() < q("uni").iter().sum::<i32>() - 30, "vignette : {:?} contre {:?}", q("vignette"), q("uni"));
        assert!(q("noir-blanc")[..3].iter().max().unwrap() - q("noir-blanc")[..3].iter().min().unwrap() < 8, "{:?}", q("noir-blanc"));
    }

    fn clips_spec(parallel: &str, n: usize, heavy: bool) -> Spec {
        let one = |t: &str| format!(r##"{{"src":"a.mp4","start":0,"end":4,"speed":1,"volume":0,"audio":false,"cover":true,"motion":{},"transition":"{t}","transition_dur":{},"grade":{{"contrast":1.1{}}}}}"##, if heavy { r#"[{"t":0,"zoom":1},{"t":1,"zoom":1.3}]"# } else { "[]" }, if t.is_empty() { 0.0 } else { 0.5 }, if heavy { ",\"vignette\":0.3" } else { "" });
        let clips: Vec<String> = (0..n).map(|i| one(if i == 0 { "" } else { "dissolve" })).collect();
        spec(&format!(r##"{{"name":"x","width":1080,"height":1920,"fps":30,"parallel":{parallel},"clips":[{}]}}"##, clips.join(",")))
    }
    #[test]
    fn un_plan_qui_commence_pile_sur_un_temps_fort_donne_un_graphe_valide() {
        // 2 s de film = 4 temps pleins à 120 bpm : le décalage est exactement 0, et ne doit pas s'écrire « -0 » (t--0 n'est pas une expression)
        assert_eq!((num(-0.0), num6(-0.0), num(-0.0004), num(0.5), num(-1.25)), ("0".into(), "0".into(), "0".into(), "0.5".into(), "-1.25".into()));
        let b = Beat { bpm: 120.0, first: 0.0, every: 1.0 };
        for start in [0.0, 0.5, 2.0, 4.0, 7.5] { let f = fx_filters(&["pulse".into(), "flash".into(), "shake".into()], &b, start, 320, 180, 1.0); assert!(!f.contains("--") && !f.contains("t--"), "{start} : {f}"); }
    }
    #[test]
    fn plans_a_rendre_a_part_seulement_sur_demande_et_quand_ca_vaut_le_coup() {
        assert!(parts_to_render(&clips_spec("null", 3, true)).is_empty(), "par défaut : une seule passe");
        assert!(parts_to_render(&clips_spec("false", 3, true)).is_empty());
        assert!(parts_to_render(&clips_spec("true", 1, true)).is_empty(), "un seul plan : rien à répartir");
        assert_eq!(parts_to_render(&clips_spec("true", 3, true)), vec![0, 1, 2], "trois plans lourds : tous à part");
        assert!(parts_to_render(&clips_spec("true", 3, false)).is_empty(), "des plans simples restent dans la passe finale");
        // un seul plan lourd parmi des simples : le détour ne paie pas
        let mut s = clips_spec("true", 3, false); s.clips[1].motion = vec![Key { t: 0.0, zoom: 1.0, x: 0.0, y: 0.0, rot: 0.0, ease: None }, Key { t: 1.0, zoom: 1.3, x: 0.0, y: 0.0, rot: 0.0, ease: None }];
        assert!(parts_to_render(&s).is_empty());
        // la place de disque est comptée : des plans trop longs ne sont pas tous rendus à part
        let mut big = clips_spec("true", 4, true); for c in big.clips.iter_mut() { c.end = 600.0; }
        assert!(parts_to_render(&big).len() < 4, "{:?}", parts_to_render(&big));
        assert!(part_workers(1) == 1 && (2..=4).contains(&part_workers(9)));
    }
    #[test]
    fn la_chaine_d_un_plan_rendue_seule_est_celle_du_film_complet() {
        // même texte de filtres : la chaîne extraite n'a rien perdu en route
        let s = clips_spec("null", 3, true);
        let (full, _) = filter_graph(&s);
        for i in 0..3 { let own = clip_video_lines(&s, i, i, clip_starts(&s)[i]).join(";\n"); assert!(full.contains(&own), "plan {i} : sa chaîne est dans le graphe du film"); }
        // lu à part, un plan devient une simple entrée relue ; les transitions et le son restent dans le graphe final
        let (apart, _) = filter_graph_pre(&s, &[], &[Some(3), Some(4), Some(5)]);
        assert!(apart.contains("[3:v]settb=AVTB[v0]") && apart.contains("[5:v]settb=AVTB[v2]") && apart.contains("xfade") && !apart.contains("zoompan") == !full.contains("zoompan") || !apart.contains("scale="), "{apart}");
        assert!(apart.contains("[0:a]") || apart.contains("anullsrc"), "le son reste dans la passe finale");
    }
    #[test]
    fn un_plan_qui_echoue_a_part_remonte_l_erreur_sans_rien_laisser() {
        let dir = std::env::temp_dir().join(format!("apart-err{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        let s = clips_spec("true", 2, true);
        let inputs = vec![dir.join("absent.mp4"), dir.join("absent.mp4")];
        if studio_tools().ffmpeg.is_none() { return; }
        let e = render_clips_apart(&s, &inputs, &dir, &[0, 1], &mut |_| {}).unwrap_err();
        assert!(e.contains("plan"), "{e}");
        let _ = std::fs::remove_dir_all(&dir);
    }
    /// Les mêmes images, qu'on rende en une passe ou plan par plan : une somme de contrôle par image du film.
    #[test]
    fn rendu_parallele_donne_exactement_les_memes_images_et_le_meme_son() {
        if studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("apart{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x180:d=2:r=25", "-f", "lavfi", "-i", "sine=f=440:d=2", "-shortest", "-pix_fmt", "yuv420p", "-c:a", "aac", "a.mp4"]).current_dir(&dir).status().unwrap().success());
        let root = dir.to_string_lossy().to_string();
        let film = |parallel: &str| format!(r##"{{"name":"{parallel}","width":320,"height":180,"fps":25,"parallel":{parallel},"beat":{{"bpm":120,"first":0,"every":1}},"clips":[
            {{"src":"a.mp4","start":0,"end":2,"speed":1,"volume":1,"audio":true,"cover":true,"motion":[{{"t":0,"zoom":1}},{{"t":1,"zoom":1.3,"x":0.3}}],"grade":{{"contrast":1.1,"vignette":0.4,"warmth":0.3}},"fx":["pulse","flash"]}},
            {{"src":"","color":"#204060","start":0,"end":1.5,"speed":1,"volume":0,"audio":false,"image":true,"transition":"dissolve","transition_dur":0.5,"motion":[{{"t":0,"zoom":1.2}},{{"t":1,"zoom":1}}],"grade":{{"saturation":1.3}}}},
            {{"src":"a.mp4","start":0.5,"end":2,"speed":0.8,"volume":1,"audio":true,"cover":true,"transition":"slideleft","transition_dur":0.4,"grade":{{"vignette":0.2}},"fx":["shake"]}}]}}"##);
        let sums = |parallel: &str| -> (String, String) {
            let r = render(root.clone(), film(parallel), &|_| {}).unwrap();
            let f = Path::new(&root).join(&r.out);
            let md = |maps: &[&str]| { let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(&f).args(maps).args(["-f", "framemd5", "-"]).output().unwrap(); String::from_utf8_lossy(&o.stdout).lines().filter(|l| !l.starts_with('#')).map(|l| l.rsplit(',').next().unwrap_or("").trim().to_string()).collect::<Vec<_>>().join("\n") };
            (md(&["-map", "0:v:0", "-c:v", "rawvideo"]), md(&["-map", "0:a:0", "-c:a", "pcm_s16le"]))
        };
        let (v1, a1) = sums("false"); let (v2, a2) = sums("true");
        assert!(v1.lines().count() > 60, "le film a bien ses images : {}", v1.lines().count());
        assert_eq!(v1, v2, "images différentes entre une passe et plan par plan");
        assert_eq!(a1, a2, "son différent entre une passe et plan par plan");
        let _ = std::fs::remove_dir_all(&dir);
    }
    /// Banc : six plans de 4 s en 1080 × 1920 avec mouvement et vignette, en une passe puis plan par plan. `cargo test --lib banc_de_rendu_parallele -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn banc_de_rendu_parallele() {
        if studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("bancp{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1080x1920:d=4:r=30", "-pix_fmt", "yuv420p", "a.mp4"]).current_dir(&dir).status().unwrap().success());
        let root = dir.to_string_lossy().to_string();
        let film = |parallel: &str, n: usize| { let c = |i: usize| format!(r##"{{"src":"a.mp4","start":0,"end":4,"speed":1,"volume":0,"audio":false,"cover":true,"motion":[{{"t":0,"zoom":1}},{{"t":1,"zoom":1.3}}],"transition":"{}","transition_dur":{},"grade":{{"contrast":1.1,"vignette":0.3}}}}"##, if i == 0 { "" } else { "dissolve" }, if i == 0 { 0.0 } else { 0.5 }); format!(r##"{{"name":"b{parallel}{n}","width":1080,"height":1920,"fps":30,"parallel":{parallel},"clips":[{}]}}"##, (0..n).map(c).collect::<Vec<_>>().join(",")) };
        for n in [2usize, 6] {
            let time = |p: &str| { let t0 = std::time::Instant::now(); let r = render(root.clone(), film(p, n), &|_| {}).unwrap(); (t0.elapsed().as_secs_f64(), r.log) };
            let (serial, _) = time("false"); let (par, log) = time("true");
            println!("BANC {n} plans de 4 s : une passe {serial:.1} s, plan par plan {par:.1} s, gain x{:.2} {log}", serial / par);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Banc de performance : un film de 8 s en 1080 × 1920 avec mouvement, transitions et étalonnage. `cargo test --lib banc_de_rendu -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn banc_de_rendu() {
        if studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("banc{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1080x1920:d=4:r=30", "-pix_fmt", "yuv420p", "a.mp4"]).current_dir(&dir).status().unwrap().success());
        let root = dir.to_string_lossy().to_string();
        let clip = |t: &str| format!(r##"{{"src":"a.mp4","start":0,"end":4,"speed":1,"volume":0,"audio":false,"cover":true,"motion":[{{"t":0,"zoom":1}},{{"t":1,"zoom":1.3}}],"transition":"{t}","transition_dur":{},"grade":{{"contrast":1.1,"vignette":0.3,"grain":0.2}}}}"##, if t.is_empty() { 0.0 } else { 0.5 });
        let spec = format!(r##"{{"name":"banc","width":1080,"height":1920,"fps":30,"clips":[{},{}]}}"##, clip(""), clip("dissolve"));
        let t0 = std::time::Instant::now();
        let r = render(root.clone(), spec, &|_| {}).unwrap();
        let s = t0.elapsed().as_secs_f64();
        let mo = std::fs::metadata(std::path::Path::new(&root).join(&r.out)).unwrap().len() as f64 / 1e6;
        println!("BANC DE RENDU : 8 s en 1080x1920 rendues en {s:.1} s ({:.2}x le temps réel), fichier de {mo:.1} Mo", 8.0 / s);
        assert!(s < 180.0, "rendu trop lent : {s:.1} s pour 8 s de film");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn calque_a_la_derive_se_deplace_vraiment() {
        if studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("derive{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        // un carré blanc de 40 px sur transparent, posé à gauche, qui dérive de 100 px vers la droite en 2 s
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=white:s=40x40,format=rgba", "-frames:v", "1", "carre.png"]).current_dir(&dir).status().unwrap().success());
        let png = std::fs::read(dir.join("carre.png")).unwrap();
        let b64 = { const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"; let mut o = String::new(); for c in png.chunks(3) { let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32; for i in 0..4 { if i <= c.len() { o.push(T[((n >> (18 - 6 * i)) & 63) as usize] as char); } else { o.push('='); } } } o };
        let root = dir.to_string_lossy().to_string();
        let at = |t: f64| -> usize {
            let spec = format!(r##"{{"name":"d","width":160,"height":90,"fps":10,"frame":{t},"clips":[{{"src":"","color":"#000000","start":0,"end":2,"speed":1,"volume":0,"audio":false,"image":true,"motion":[]}}],"overlays":[{{"png":"{b64}","x":10,"y":20,"start":0,"end":2,"drift_x":100}}]}}"##);
            let r = render(root.clone(), spec, &|_| {}).unwrap();
            let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(std::path::Path::new(&root).join(&r.out)).args(["-vf", "crop=160:1:0:40,format=gray", "-f", "rawvideo", "-"]).output().unwrap();
            o.stdout.iter().position(|v| *v > 128).unwrap_or(9999)
        };
        let (x0, x1) = (at(0.0), at(1.0));
        assert!((x0 as i32 - 10).abs() <= 3, "départ à x = 10 : {x0}");
        assert!((x1 as i32 - 60).abs() <= 6, "à mi-parcours le calque a dérivé de 50 px : {x1}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn zoom_doux_part_grand_et_se_pose_a_taille_normale() {
        if studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("zoomdoux{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        // un carré blanc de 40 px sur transparent, centré en (80, 45), qui se pose de 125 % à 100 %
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=white:s=40x40,format=rgba", "-frames:v", "1", "carre.png"]).current_dir(&dir).status().unwrap().success());
        let png = std::fs::read(dir.join("carre.png")).unwrap();
        let b64 = { const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"; let mut o = String::new(); for c in png.chunks(3) { let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32; for i in 0..4 { if i <= c.len() { o.push(T[((n >> (18 - 6 * i)) & 63) as usize] as char); } else { o.push('='); } } } o };
        let root = dir.to_string_lossy().to_string();
        let width = |t: f64, zoom: f64| -> usize {
            let spec = format!(r##"{{"name":"z","width":160,"height":90,"fps":10,"frame":{t},"clips":[{{"src":"","color":"#000000","start":0,"end":2,"speed":1,"volume":0,"audio":false,"image":true,"motion":[]}}],"overlays":[{{"png":"{b64}","x":60,"y":25,"start":0,"end":2,"zoom":{zoom}}}]}}"##);
            let r = render(root.clone(), spec, &|_| {}).unwrap();
            let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(std::path::Path::new(&root).join(&r.out)).args(["-vf", "crop=160:1:0:45,format=gray", "-f", "rawvideo", "-"]).output().unwrap();
            o.stdout.iter().filter(|v| **v > 128).count()
        };
        let (debut, fin, sans) = (width(0.0, 1.25), width(1.0, 1.25), width(0.0, 0.0));
        assert!(debut >= 47 && debut <= 53, "au début le texte est à 125 % (50 px) : {debut} (fin {fin}, sans {sans})");
        assert!(fin >= 38 && fin <= 42, "à la fin il est posé à 100 % (40 px) : {fin}");
        assert!(sans >= 38 && sans <= 42, "sans zoom il reste à 40 px : {sans}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn la_sortie_en_zoom_doux_grossit_le_texte_pendant_son_fondu() {
        if studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("zoomout{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=white:s=40x40,format=rgba", "-frames:v", "1", "carre.png"]).current_dir(&dir).status().unwrap().success());
        let png = std::fs::read(dir.join("carre.png")).unwrap();
        let b64 = { const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"; let mut o = String::new(); for c in png.chunks(3) { let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32; for i in 0..4 { if i <= c.len() { o.push(T[((n >> (18 - 6 * i)) & 63) as usize] as char); } else { o.push('='); } } } o };
        let root = dir.to_string_lossy().to_string();
        // calque de 0 à 2 s, fondu de sortie de 0,4 s : à 1,6 s il commence (40 px), à 1,8 s il est à mi-fondu (≈ 44 px)
        let width = |t: f64, z: f64| -> usize {
            let spec = format!(r##"{{"name":"z","width":160,"height":90,"fps":10,"frame":{t},"clips":[{{"src":"","color":"#000000","start":0,"end":2,"speed":1,"volume":0,"audio":false,"image":true,"motion":[]}}],"overlays":[{{"png":"{b64}","x":60,"y":25,"start":0,"end":2,"fade_out":0.4,"zoom_out":{z}}}]}}"##);
            let r = render(root.clone(), spec, &|_| {}).unwrap();
            let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(std::path::Path::new(&root).join(&r.out)).args(["-vf", "crop=160:1:0:45,format=gray", "-f", "rawvideo", "-"]).output().unwrap();
            o.stdout.iter().filter(|v| **v > 40).count()
        };
        let (debut, milieu, sans) = (width(1.5, 1.12), width(1.8, 1.12), width(1.8, 0.0));
        assert!(debut >= 38 && debut <= 42, "avant la sortie : taille normale ({debut})");
        assert!(milieu >= 43 && milieu <= 47, "à mi-fondu : agrandi à ≈ 44 px ({milieu})");
        assert!(sans >= 38 && sans <= 42, "sans zoom de sortie : 40 px ({sans})");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn table_de_couleurs_cube_change_les_couleurs_au_rendu() {
        if studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("lut{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(dir.join("looks")).unwrap();
        // une table 2x2x2 qui échange rouge et bleu
        let mut cube = String::from("LUT_3D_SIZE 2\n");
        for b in 0..2 { for g in 0..2 { for r in 0..2 { cube.push_str(&format!("{} {} {}\n", b, g, r)); } } }
        std::fs::write(dir.join("looks/swap.cube"), cube).unwrap();
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0xff0000:s=160x90:d=1:r=10", "-pix_fmt", "yuv420p", "rouge.mp4"]).current_dir(&dir).status().unwrap().success());
        let root = dir.to_string_lossy().to_string();
        let px = |lut: &str| -> (u8, u8, u8) {
            let spec = format!(r##"{{"name":"l","width":160,"height":90,"fps":10,"frame":0.2,"clips":[{{"src":"rouge.mp4","start":0,"end":1,"speed":1,"volume":0,"audio":false,"motion":[]{lut}}}]}}"##);
            let r = render(root.clone(), spec, &|_| {}).unwrap();
            let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(std::path::Path::new(&root).join(&r.out)).args(["-vf", "crop=1:1:80:45,format=rgb24", "-f", "rawvideo", "-"]).output().unwrap();
            (o.stdout[0], o.stdout[1], o.stdout[2])
        };
        let (r0, _, b0) = px(""); assert!(r0 > 200 && b0 < 60, "sans table : rouge ({r0},{b0})");
        let (r1, _, b1) = px(r#","lut":"looks/swap.cube""#); assert!(b1 > 200 && r1 < 60, "avec la table : bleu ({r1},{b1})");
        // à moitié : entre le rouge d'origine et le bleu de la table (ni l'un ni l'autre)
        let (rm, _, bm) = px(r#","lut":"looks/swap.cube","lut_mix":0.5"#);
        assert!(rm > 90 && rm < 170 && bm > 90 && bm < 170, "à moitié : mélange ({rm},{bm})");
        let (rz, _, bz) = px(r#","lut":"looks/swap.cube","lut_mix":0"#); assert!(rz > 200 && bz < 60, "intensité nulle : image d'origine ({rz},{bz})");
        let spec = r#"{"name":"l","width":160,"height":90,"fps":10,"clips":[{"src":"rouge.mp4","start":0,"end":1,"speed":1,"volume":0,"audio":false,"motion":[],"lut":"../x.cube"}]}"#;
        assert!(render(root.clone(), spec.to_string(), &|_| {}).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn b64_of(b: &[u8]) -> String { const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"; let mut o = String::new(); for ch in b.chunks(3) { let n = (ch[0] as u32) << 16 | (*ch.get(1).unwrap_or(&0) as u32) << 8 | *ch.get(2).unwrap_or(&0) as u32; for k in 0..4 { if k <= ch.len() { o.push(T[((n >> (18 - 6 * k)) & 63) as usize] as char); } else { o.push('='); } } } o }
    /// PNG d'une couleur (ou transparent) de la taille d'une bande de légendes, en base64.
    fn band_png(dir: &Path, color: &str, w: u32, h: u32) -> String {
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", &format!("color=c={color}:s={w}x{h},format=rgba"), "-frames:v", "1", "t.png"]).current_dir(dir).status().unwrap().success());
        b64_of(&std::fs::read(dir.join("t.png")).unwrap())
    }
    #[test]
    fn piste_unique_de_legendes_montre_le_bon_etat_au_bon_instant() {
        if studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("capband{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        let root = dir.to_string_lossy().to_string();
        let (gap, red, lime, blue) = (band_png(&dir, "black@0.0", 160, 20), band_png(&dir, "red", 160, 20), band_png(&dir, "lime", 160, 20), band_png(&dir, "blue", 160, 20));
        let at = |t: f64| -> (u8, u8, u8) {
            let spec = format!(r##"{{"name":"s","width":160,"height":90,"fps":10,"frame":{t},"clips":[{{"src":"","color":"#000000","start":0,"end":2,"speed":1,"volume":0,"audio":false,"image":true,"motion":[]}}],"subs":[{{"y":60,"gap":"{gap}","lines":[{{"png":"{red}","start":0.2,"end":0.6}},{{"png":"{lime}","start":0.6,"end":1.0}},{{"png":"{blue}","start":1.4,"end":1.8}}]}}]}}"##);
            let r = render(root.clone(), spec, &|_| {}).unwrap();
            let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(Path::new(&root).join(&r.out)).args(["-vf", "crop=1:1:80:70,format=rgb24", "-f", "rawvideo", "-"]).output().unwrap();
            (o.stdout[0], o.stdout[1], o.stdout[2])
        };
        assert_eq!(at(0.1), (0, 0, 0), "avant la première légende");
        let (r, g, b) = at(0.4); assert!(r > 200 && g < 60 && b < 60, "rouge : {r},{g},{b}");
        let (r, g, b) = at(0.8); assert!(g > 200 && r < 60 && b < 60, "vert : {r},{g},{b}");
        assert_eq!(at(1.2), (0, 0, 0), "entre deux légendes");
        let (r, g, b) = at(1.6); assert!(b > 200 && r < 60 && g < 60, "bleu : {r},{g},{b}");
        assert_eq!(at(1.9), (0, 0, 0), "après la dernière");
        let _ = std::fs::remove_dir_all(&dir);
    }
    /// Banc : N légendes sur 60 s en 1080 × 1920, en une piste ou en un calque chacune. `cargo test --lib banc_de_legendes -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn banc_de_legendes() {
        if studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("capbench{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        let root = dir.to_string_lossy().to_string();
        let (gap, red) = (band_png(&dir, "black@0.0", 1080, 300), band_png(&dir, "red@0.8", 1080, 300));
        for n in [60usize, 150, 400, 1500] {
            let step = 60.0 / n as f64;
            let lines: Vec<String> = (0..n).map(|i| format!(r#"{{"png":"{red}","start":{:.3},"end":{:.3}}}"#, i as f64 * step, (i + 1) as f64 * step)).collect();
            let overlays: Vec<String> = (0..n).map(|i| format!(r#"{{"png":"{red}","x":0,"y":1500,"start":{:.3},"end":{:.3}}}"#, i as f64 * step, (i + 1) as f64 * step)).collect();
            let film = |extra: String| format!(r##"{{"name":"b","width":1080,"height":1920,"fps":30,"draft":true,"clips":[{{"src":"","color":"#202020","start":0,"end":60,"speed":1,"volume":0,"audio":false,"image":true,"motion":[]}}],{extra}}}"##);
            let t = std::time::Instant::now(); render(root.clone(), film(format!(r#""subs":[{{"y":1500,"gap":"{gap}","lines":[{}]}}]"#, lines.join(","))), &|_| {}).unwrap(); let piste = t.elapsed().as_secs_f64();
            let t = std::time::Instant::now(); let calques = match render(root.clone(), film(format!(r#""overlays":[{}]"#, overlays.join(","))), &|_| {}) { Ok(_) => format!("{:.1} s", t.elapsed().as_secs_f64()), Err(e) => format!("ÉCHEC ({})", e.chars().take(60).collect::<String>()) };
            println!("{n} légendes sur 60 s : une piste {piste:.1} s, un calque chacune {calques}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[test]
    fn sequence_d_images_3d_suit_les_images_du_film() {
        if studio_tools().ffmpeg.is_none() { return; }
        assert!(seq_dir_ok("rendus/.seq-ab12") && !seq_dir_ok("rendus/../x") && !seq_dir_ok("autre/.seq-a") && !seq_dir_ok("rendus/.seq-a/b") && !seq_dir_ok("/rendus/.seq-a"));
        let dir = std::env::temp_dir().join(format!("seq{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        let root = dir.to_string_lossy().to_string();
        // trois images pleines : rouge, vert, bleu
        for (i, c) in ["red", "lime", "blue"].iter().enumerate() {
            assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", &format!("color=c={c}:s=40x40,format=rgba"), "-frames:v", "1", "t.png"]).current_dir(&dir).status().unwrap().success());
            let b = std::fs::read(dir.join("t.png")).unwrap();
            let b64 = { const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"; let mut o = String::new(); for ch in b.chunks(3) { let n = (ch[0] as u32) << 16 | (*ch.get(1).unwrap_or(&0) as u32) << 8 | *ch.get(2).unwrap_or(&0) as u32; for k in 0..4 { if k <= ch.len() { o.push(T[((n >> (18 - 6 * k)) & 63) as usize] as char); } else { o.push('='); } } } o };
            studio_seq_put(root.clone(), "rendus/.seq-test".into(), i as u32, b64).unwrap();
        }
        assert!(studio_seq_put(root.clone(), "../x".into(), 0, String::new()).is_err());
        let at = |t: f64| -> (u8, u8, u8) {
            let spec = format!(r##"{{"name":"s","width":160,"height":90,"fps":10,"frame":{t},"clips":[{{"src":"","color":"#000000","start":0,"end":2,"speed":1,"volume":0,"audio":false,"image":true,"motion":[]}}],"overlays":[{{"png":"","x":60,"y":20,"start":0.5,"end":0.8,"seq":3,"seq_dir":"rendus/.seq-test"}}]}}"##);
            let r = render(root.clone(), spec, &|_| {}).unwrap();
            let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(Path::new(&root).join(&r.out)).args(["-vf", "crop=1:1:80:40,format=rgb24", "-f", "rawvideo", "-"]).output().unwrap();
            (o.stdout[0], o.stdout[1], o.stdout[2])
        };
        assert_eq!(at(0.2), (0, 0, 0), "avant le calque");
        let (r, g, b) = at(0.5); assert!(r > 200 && g < 60 && b < 60, "image 0 rouge : {r},{g},{b}");
        let (r, g, b) = at(0.6); assert!(g > 200 && r < 60 && b < 60, "image 1 verte : {r},{g},{b}");
        let (r, g, b) = at(0.7); assert!(b > 200 && r < 60 && g < 60, "image 2 bleue : {r},{g},{b}");
        studio_seq_clear(root.clone(), "rendus/.seq-test".into()).unwrap(); assert!(!dir.join("rendus/.seq-test").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn sequence_en_reserve_prete_seulement_si_complete_et_rognee_par_anciennete() {
        let dir = std::env::temp_dir().join(format!("seqcache{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(dir.join("rendus")).unwrap();
        let root = dir.to_string_lossy().to_string();
        let make = |name: &str, frames: u32, seal: bool, bytes: usize| {
            let d = format!("rendus/.seq-{name}");
            for i in 0..frames { write_seq_frame(&root, &d, i, &vec![7u8; bytes]).unwrap(); }
            if seal { studio_seq_seal(root.clone(), d, frames).unwrap(); }
        };
        make("fini", 3, true, 1000);
        assert!(seq_ready(&root, "rendus/.seq-fini", 3), "3 images annoncées, 3 présentes");
        assert!(!seq_ready(&root, "rendus/.seq-fini", 4), "un autre nombre d'images n'est pas la même séquence");
        make("coupe", 3, false, 1000);
        assert!(!seq_ready(&root, "rendus/.seq-coupe", 3), "un export interrompu ne passe pas pour complet");
        std::fs::remove_file(dir.join("rendus/.seq-fini/f00002.png")).unwrap();
        assert!(!seq_ready(&root, "rendus/.seq-fini", 3), "une image manquante : séquence refaite");
        assert!(!seq_ready(&root, "../x", 3) && !seq_ready(&root, "rendus/.seq-fini", 0));
        // rognage : l'inachevée part, la plus ancienne part quand on dépasse, celle en cours d'usage reste
        make("vieux", 2, true, 4000); std::thread::sleep(std::time::Duration::from_millis(30));
        make("milieu", 2, true, 4000); std::thread::sleep(std::time::Duration::from_millis(30));
        make("neuf", 2, true, 4000);
        assert_eq!(seq_trim(&root, &["rendus/.seq-vieux".to_string()], 17_000).unwrap(), 3, "l'inachevée, « fini » (la plus ancienne) puis « milieu » partent ; « vieux » est en cours d'usage");
        for (n, here) in [("vieux", true), ("milieu", false), ("neuf", true), ("coupe", false), ("fini", false)] { assert_eq!(dir.join(format!("rendus/.seq-{n}")).exists(), here, "{n}"); }
        assert_eq!(seq_trim(&root, &[], 1_000_000).unwrap(), 0, "sous la limite : rien ne part");
        assert!(studio_seq_seal(root.clone(), "rendus/.seq-neuf".into(), 0).is_err() && studio_seq_seal(root.clone(), "../x".into(), 2).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[test]
    fn empreinte_des_fichiers_d_une_scene_change_avec_le_fichier() {
        let dir = std::env::temp_dir().join(format!("stamp{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(dir.join("modeles")).unwrap();
        std::fs::write(dir.join("modeles/a.glb"), b"abc").unwrap(); std::fs::write(dir.join("ciel.hdr"), b"x").unwrap(); std::fs::write(dir.join("note.txt"), b"x").unwrap();
        let root = dir.to_string_lossy().to_string();
        let a = studio_stamp(root.clone(), vec!["modeles/a.glb".into(), "ciel.hdr".into(), "note.txt".into(), "../a.glb".into(), "absent.png".into()]);
        assert!(a[0].starts_with("3:") && a[1].starts_with("1:"), "{a:?}");
        assert_eq!((a[2].as_str(), a[3].as_str(), a[4].as_str()), ("", "", ""), "type refusé, hors dossier, absent : empreinte vide");
        std::fs::write(dir.join("modeles/a.glb"), b"abcdef").unwrap();
        assert_ne!(studio_stamp(root, vec!["modeles/a.glb".into()])[0], a[0]);
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[test]
    fn scene_immobile_une_seule_image_tenue_pendant_tout_le_calque() {
        if studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("still{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        let root = dir.to_string_lossy().to_string();
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=lime:s=40x40,format=rgba", "-frames:v", "1", "t.png"]).current_dir(&dir).status().unwrap().success());
        let png = std::fs::read(dir.join("t.png")).unwrap();
        write_seq_frame(&root, "rendus/.seq-fixe", 0, &png).unwrap();
        let at = |t: f64, seq: u32, still: bool| -> Result<(u8, u8, u8), String> {
            let spec = format!(r##"{{"name":"s","width":160,"height":90,"fps":10,"frame":{t},"clips":[{{"src":"","color":"#000000","start":0,"end":2,"speed":1,"volume":0,"audio":false,"image":true,"motion":[]}}],"overlays":[{{"png":"","x":60,"y":20,"start":0.5,"end":1.5,"seq":{seq},"seq_dir":"rendus/.seq-fixe","seq_still":{still}}}]}}"##);
            let r = render(root.clone(), spec, &|_| {})?;
            let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(Path::new(&root).join(&r.out)).args(["-vf", "crop=1:1:80:40,format=rgb24", "-f", "rawvideo", "-"]).output().unwrap();
            Ok((o.stdout[0], o.stdout[1], o.stdout[2]))
        };
        assert_eq!(at(0.2, 1, true).unwrap(), (0, 0, 0), "avant le calque");
        for t in [0.5, 1.0, 1.4] { let (r, g, b) = at(t, 1, true).unwrap(); assert!(g > 200 && r < 60 && b < 60, "{t} s : l'image fixe est là : {r},{g},{b}"); }
        assert_eq!(at(1.7, 1, true).unwrap(), (0, 0, 0), "après le calque");
        assert!(at(1.0, 5, true).is_err(), "une image fixe n'a qu'une image");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn etalonnage_reel() {
        let dir = std::env::temp_dir().join(format!("grade{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        let clip = |grade: &str| format!(r##"{{"name":"g","width":160,"height":90,"fps":10,"frame":0.5,"clips":[{{"src":"","color":"#808080","start":0,"end":1,"speed":1,"volume":0,"audio":false,"image":true,"motion":[],"transition":"","transition_dur":0,"cover":false{grade}}}]}}"##);
        let root = dir.to_string_lossy().to_string();
        let rgb = |grade: &str| -> (u8, u8, u8) {
            let r = render(root.clone(), clip(grade), &|_| {}).unwrap();
            let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(std::path::Path::new(&root).join(&r.out)).args(["-vf", "crop=1:1:80:45", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).output().unwrap();
            (o.stdout[0], o.stdout[1], o.stdout[2])
        };
        let (r0, g0, b0) = rgb(""); assert!((r0 as i32 - b0 as i32).abs() < 6 && (g0 as i32 - 128).abs() < 8, "gris de départ {r0},{g0},{b0}");
        let (r1, _, b1) = rgb(r#","grade":{"warmth":1.0}"#); assert!(r1 > b1 + 15, "chaud : rouge {r1} > bleu {b1}");
        let (r2, _, b2) = rgb(r#","grade":{"warmth":-1.0}"#); assert!(b2 > r2 + 15, "froid : bleu {b2} > rouge {r2}");
        let (_, g3, _) = rgb(r#","grade":{"brightness":0.3}"#); assert!(g3 as i32 > g0 as i32 + 30, "plus clair : {g3} > {g0}");
        let (r4, g4, _) = rgb(r#","grade":{"saturation":0.0,"vignette":1.0,"grain":1.0,"sharpen":1.0,"contrast":1.2,"gamma":1.1}"#); assert!(r4 > 0 && g4 > 0, "tous les réglages ensemble passent dans ffmpeg");
    }
    #[test]
    fn filtre_d_etalonnage_borne() {
        let g = Grade { brightness: 9.0, contrast: -3.0, saturation: f64::NAN, gamma: 1.0, warmth: 0.0, vignette: 0.0, grain: 0.0, sharpen: 0.0, stabilize: 0.0, mblur: 0.0, smooth: 0.0, curve: None };
        let f = grade_filter(&g); assert!(f.starts_with("eq=brightness=0.4:contrast=0.5:saturation=0"), "{f}");
        assert_eq!(grade_filter(&Grade { brightness: 0.0, contrast: 1.0, saturation: 1.0, gamma: 1.0, warmth: 0.0, vignette: 0.0, grain: 0.0, sharpen: 0.0, stabilize: 0.0, mblur: 0.0, smooth: 0.0, curve: None }), "");
    }

    #[test]
    fn effets_sur_le_rythme_reels() {
        let dir = std::env::temp_dir().join(format!("fx{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x808080:s=160x90", "-vf", "drawbox=x=0:y=0:w=20:h=90:color=red:t=fill", "-frames:v", "1", "e.png"]).current_dir(&dir).status().unwrap().success());
        let root = dir.to_string_lossy().to_string();
        let pix = |fx: &str, at: f64, x: u32| -> (u8, u8, u8) {
            let sp = format!(r##"{{"name":"f","width":160,"height":90,"fps":10,"frame":{at},"beat":{{"bpm":120,"first":0,"every":1}},"clips":[{{"src":"e.png","start":0,"end":1,"speed":1,"volume":0,"audio":false,"image":true,"motion":[],"transition":"","transition_dur":0,"cover":true,"fx":[{fx}]}}]}}"##);
            let r = render(root.clone(), sp, &|_| {}).unwrap();
            let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(std::path::Path::new(&root).join(&r.out)).args(["-vf", &format!("crop=1:1:{x}:45"), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).output().unwrap();
            (o.stdout[0], o.stdout[1], o.stdout[2])
        };
        let red = |p: (u8, u8, u8)| p.0 > 150 && p.1 < 90;
        assert!(red(pix("", 0.0, 18)), "sans effet : bande rouge à x=18");
        assert!(!red(pix("\"pulse\"", 0.0, 18)), "pulsation : l'image grossit sur le temps fort, la bande recule");
        assert!(red(pix("\"pulse\"", 0.25, 18)), "entre deux temps l'image est presque revenue");
        let (_, on, _) = pix("\"flash\"", 0.0, 120); let (_, off, _) = pix("\"flash\"", 0.25, 120);
        assert!(on as i32 > off as i32 + 25, "flash : {on} sur le temps, {off} entre deux");
        let _ = pix("\"shake\",\"pulse\",\"flash\"", 0.05, 120); // les trois ensemble passent dans ffmpeg
    }
    #[test]
    fn texte_qui_jaillit_reel() {
        let dir = std::env::temp_dir().join(format!("pop{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        let ff = |a: &[&str]| assert!(cmd("ffmpeg").args(["-v", "error", "-y"]).args(a).current_dir(&dir).status().unwrap().success());
        ff(&["-f", "lavfi", "-i", "color=c=red:s=40x40", "-frames:v", "1", "r.png"]);
        let b64 = encode_b64(&std::fs::read(dir.join("r.png")).unwrap());
        assert_eq!(png_size(&b64), Some((40, 40)));
        let root = dir.to_string_lossy().to_string();
        let pix = |at: f64, x: u32, y: u32| -> (u8, u8, u8) {
            let sp = format!(r##"{{"name":"p","width":160,"height":90,"fps":20,"frame":{at},"clips":[{{"src":"","color":"#000000","start":0,"end":2,"speed":1,"volume":0,"audio":false,"image":true,"motion":[],"transition":"","transition_dur":0,"cover":false}}],"overlays":[{{"png":"{b64}","x":60,"y":25,"start":0,"end":2,"fade_in":0.1,"fade_out":0,"pop":true}}]}}"##);
            let r = render(root.clone(), sp, &|_| {}).unwrap();
            let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(std::path::Path::new(&root).join(&r.out)).args(["-vf", &format!("crop=1:1:{x}:{y}"), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).output().unwrap();
            (o.stdout[0], o.stdout[1], o.stdout[2])
        };
        assert!(pix(0.05, 62, 45).0 < 60, "au début le calque est minuscule");
        assert!(pix(1.0, 62, 45).0 > 200, "à la fin il est à sa taille (coin en x=62)");
        assert!(pix(1.0, 98, 62).0 > 200, "et couvre bien tout son carré");
    }
    #[test]
    fn duck_gain_without_zones_is_unchanged_and_zones_override_the_depth() {
        let plain = Ducking { depth: 9.0, attack: 0.05, release: 0.3, lift: 2.0, zones: vec![] };
        let g = duck_gain(&plain, &[(1.0, 2.0)]);
        assert!(g.starts_with("pow(10,(2-(11)*") && !g.contains("between"), "{g}");
        let zoned = Ducking { zones: vec![DuckZone { from: 3.0, to: 5.0, depth: 0.0 }, DuckZone { from: 8.0, to: 9.0, depth: 20.0 }], ..plain };
        let z = duck_gain(&zoned, &[(1.0, 2.0)]);
        assert!(z.contains("if(between(t,3,5),0,if(between(t,8,9),20,9))"), "{z}");
    }

    #[test]
    fn ducking_zones_are_validated() {
        let spec = |zones: &str| format!(r#"{{"name":"d","width":160,"height":90,"fps":10,"clips":[{{"src":"v.mp4","start":0,"end":1}}],"audio":[{{"src":"a.wav","dur":1}},{{"src":"b.wav","dur":1,"voice":true}}],"ducking":{{"depth":9.0,"zones":{zones}}}}}"#);
        let ok: Spec = serde_json::from_str(&spec(r#"[{"from":1,"to":2,"depth":0}]"#)).unwrap();
        assert!(check(&ok).is_ok(), "zone valide");
        let bad_depth: Spec = serde_json::from_str(&spec(r#"[{"from":1,"to":2,"depth":99}]"#)).unwrap();
        assert!(check(&bad_depth).is_err(), "profondeur hors bornes");
        let reversed: Spec = serde_json::from_str(&spec(r#"[{"from":3,"to":2,"depth":5}]"#)).unwrap();
        assert!(check(&reversed).is_err(), "zone à l'envers");
    }

    #[test]
    fn asset_path_accepts_textures_and_hdr_inside_the_studio_folder_only() {
        let dir = std::env::temp_dir().join(format!("asset{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("maps")).unwrap(); std::fs::write(dir.join("maps/peau.png"), b"x").unwrap(); std::fs::write(dir.join("maps/ciel.hdr"), b"x").unwrap(); std::fs::write(dir.join("maps/secret.txt"), b"x").unwrap();
        let root = dir.to_string_lossy().to_string();
        assert_eq!(asset_path(&root, "maps/peau.png").unwrap().1, 30_000_000);
        assert_eq!(asset_path(&root, "maps\\ciel.hdr").unwrap().1, 80_000_000);
        for bad in ["maps/secret.txt", "../x.png", "/etc/x.png", "C:/x.png", "maps//peau.png", "maps/absent.png", "maps/peau.exe"] { assert!(asset_path(&root, bad).is_err(), "{bad} doit être refusé"); }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn fx_amount_scales_each_effect_and_one_keeps_the_original_graph() {
        let b = Beat { bpm: 120.0, first: 0.0, every: 1.0 };
        let kinds: Vec<String> = vec!["pulse".into(), "flash".into(), "shake".into()];
        let base = fx_filters(&kinds, &b, 0.0, 160, 90, 1.0);
        assert!(base.contains("1+0.06*exp") && base.contains("brightness='0.2*exp") && base.contains("iw*0.012*exp"), "réglage d'origine : {base}");
        let strong = fx_filters(&kinds, &b, 0.0, 160, 90, 2.0);
        assert!(strong.contains("1+0.12*exp") && strong.contains("brightness='0.4*exp") && strong.contains("iw*0.024*exp"), "deux fois plus fort : {strong}");
        let weak = fx_filters(&kinds, &b, 0.0, 160, 90, 0.5);
        assert!(weak.contains("1+0.03*exp") && weak.contains("brightness='0.1*exp"), "deux fois plus doux : {weak}");
    }

    #[test]
    fn fx_amount_is_bounded_and_ignores_garbage() {
        let b = Beat { bpm: 120.0, first: 0.0, every: 1.0 };
        let k: Vec<String> = vec!["flash".into()];
        assert_eq!(fx_filters(&k, &b, 0.0, 16, 9, 99.0), fx_filters(&k, &b, 0.0, 16, 9, 2.0));
        assert_eq!(fx_filters(&k, &b, 0.0, 16, 9, 0.0), fx_filters(&k, &b, 0.0, 16, 9, 0.2));
        assert_eq!(fx_filters(&k, &b, 0.0, 16, 9, f64::NAN), fx_filters(&k, &b, 0.0, 16, 9, 1.0));
    }

    #[test]
    fn filtres_d_effets_bornes() {
        let b = Beat { bpm: 1000.0, first: 0.2, every: 3.0 };
        let f = fx_filters(&["pulse".into(), "rm -rf".into(), "flash".into(), "shake".into(), "pulse".into()], &b, 1.0, 160, 90, 1.0);
        assert!(f.contains("scale=w=") && f.contains("eq=brightness") && !f.contains("rm"), "{f}");
        assert_eq!(f.matches("pulse").count(), 0); assert_eq!(fx_filters(&["inconnu".into()], &b, 0.0, 160, 90, 1.0), "");
    }

    #[test]
    fn planche_aux_instants_choisis() {
        if studio_tools().ffmpeg.is_none() { return; }
        let d = std::env::temp_dir().join(format!("vh-sheetat-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap();
        let clip = |c: &str| format!(r##"{{"src":"","color":"{c}","start":0,"end":3,"speed":1,"volume":0,"audio":false,"image":true,"motion":[],"transition":"","transition_dur":0,"cover":false}}"##);
        // instants donnés dans le désordre et en double : une vignette par image distincte, dans l'ordre du film
        let sp = format!(r##"{{"name":"cles","width":160,"height":90,"fps":10,"sheet_at":[5.5,0.5,3.5,3.5],"clips":[{},{}]}}"##, clip("#ff0000"), clip("#0000ff"));
        let r = render(d.to_str().unwrap().to_string(), sp, &|_| {}).unwrap();
        let px = |x: u32, y: u32| { let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(d.join(&r.out)).args(["-vf", &format!("crop=1:1:{x}:{y}"), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).output().unwrap(); o.stdout[..3].to_vec() };
        let p = cmd("ffprobe").args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0"]).arg(d.join(&r.out)).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&p.stdout).trim(), "488,90", "3 vignettes sur une ligne");
        let (a, b, c) = (px(12, 12), px(176, 12), px(340, 12));
        assert!(a[0] > 200 && a[2] < 50, "0,5 s : rouge {a:?}"); assert!(b[2] > 200 && b[0] < 50, "3,5 s : bleu {b:?}"); assert!(c[2] > 200 && c[0] < 50, "5,5 s : bleu {c:?}");
        let vide = format!(r##"{{"name":"x","width":160,"height":90,"fps":10,"sheet_at":[-1.0],"clips":[{}]}}"##, clip("#ff0000"));
        assert!(render(d.to_str().unwrap().to_string(), vide, &|_| {}).is_err(), "aucun instant valable");
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn plan_pris_loin_dans_une_longue_source() {
        if studio_tools().ffmpeg.is_none() { return; }
        let d = std::env::temp_dir().join(format!("vh-seek-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap();
        // 40 s : rouge pendant 20 s, puis bleu ; avec son
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=160x90:r=25:d=20", "-f", "lavfi", "-i", "color=c=blue:s=160x90:r=25:d=20", "-f", "lavfi", "-i", "sine=f=440:d=40", "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-map", "2:a",   "-g", "50", "-c:a", "aac", "src.mp4"]).current_dir(&d).status().unwrap().success());
        let root = d.to_str().unwrap().to_string();
        let px = |rel: &str| { let o = cmd("ffmpeg").args(["-v", "error", "-i"]).arg(d.join(rel)).args(["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).output().unwrap(); o.stdout[..3].to_vec() };
        let at = |start: f64, end: f64, t: f64| -> Vec<u8> {
            let sp = format!(r##"{{"name":"s{start}","width":160,"height":90,"fps":25,"frame":{t},"clips":[{{"src":"src.mp4","start":{start},"end":{end},"speed":1,"volume":1,"audio":true,"image":false,"motion":[],"transition":"","transition_dur":0,"cover":false}}]}}"##);
            px(&render(root.clone(), sp, &|_| {}).unwrap().out)
        };
        let a = at(15.3, 17.0, 0.5); assert!(a[0] > 200 && a[2] < 50, "15,8 s de la source : rouge {a:?}");
        let b = at(25.0, 27.0, 0.5); assert!(b[2] > 200 && b[0] < 50, "25,5 s de la source : bleu {b:?}");
        // la frontière à 20 s tombe au bon endroit dans un plan pris à partir de 18,6 s (sauté jusqu'à 17 s)
        let c = at(18.6, 22.0, 1.0); assert!(c[0] > 200 && c[2] < 50, "19,6 s : encore rouge {c:?}");
        let e = at(18.6, 22.0, 1.8); assert!(e[2] > 200 && e[0] < 50, "20,4 s : bleu {e:?}");
        std::fs::remove_dir_all(d).ok();
    }
}

#[cfg(test)]
mod brouillon {
    use super::*;
    #[test]
    fn un_brouillon_se_rend_et_garde_le_meme_film() {
        if studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("draft{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        let root = dir.to_string_lossy().to_string();
        let spec = |d: bool| format!(r##"{{"name":"b","folder":"t","width":160,"height":90,"fps":10,"draft":{d},"clips":[{{"src":"","color":"#204080","start":0,"end":2,"speed":1,"volume":0,"audio":false,"image":true,"motion":[]}}]}}"##);
        let a = render(root.clone(), spec(false), &|_| {}).unwrap(); let b = render(root.clone(), spec(true), &|_| {}).unwrap();
        let dur = |o: &str| -> f64 { let p = studio_probe(root.clone(), o.to_string()).unwrap(); p.duration };
        assert!((dur(&a.out) - dur(&b.out)).abs() < 0.2, "même durée");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn la_qualite_max_donne_un_fichier_plus_riche_pour_le_meme_film() {
        if studio_tools().ffmpeg.is_none() { return; }
        let dir = std::env::temp_dir().join(format!("qmax{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        // une source riche en détail (mire + bruit) : la qualité visée se lit dans la taille du fichier
        assert!(cmd("ffmpeg").args(["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:d=2:r=15,noise=alls=25:allf=t", "-pix_fmt", "yuv420p", "src.mp4"]).current_dir(&dir).status().unwrap().success());
        let root = dir.to_string_lossy().to_string();
        let spec = |q: bool, f: &str| format!(r##"{{"name":"q","folder":"{f}","width":640,"height":360,"fps":15,"max_quality":{q},"clips":[{{"src":"src.mp4","start":0,"end":2,"speed":1,"volume":0,"audio":false,"motion":[]}}]}}"##);
        let a = render(root.clone(), spec(false, "n"), &|_| {}).unwrap(); let b = render(root.clone(), spec(true, "m"), &|_| {}).unwrap();
        let size = |o: &str| std::fs::metadata(dir.join(o)).unwrap().len() as f64;
        let (sa, sb) = (size(&a.out), size(&b.out));
        // L'encodeur d'Apple vise un débit et s'en écarte un peu sur 2 s de vidéo : l'écart mesuré y est plus faible (8 % sur un Mac Intel).
        let marge = if video_encoder(21, 640, 360).unwrap().name == "h264_videotoolbox" { 1.03 } else { 1.1 };
        assert!(sb > sa * marge, "qualité max : {sb} octets contre {sa}");
        let dur = |o: &str| studio_probe(root.clone(), o.to_string()).unwrap().duration;
        assert!((dur(&a.out) - dur(&b.out)).abs() < 0.2, "même durée");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
