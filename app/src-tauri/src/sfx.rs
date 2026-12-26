//! Bruitages synthétisés ici (ffmpeg, sans aucun échantillon de tiers) : whoosh, impact, montée, pop, clic, ding.
//! Écrits dans `sons/`, jamais par-dessus un fichier existant.
use serde::Serialize;

#[derive(Serialize, Debug)]
pub struct Made { pub path: String, pub seconds: f64 }

/// (nom, durée par défaut, expression de l'onde en fonction de `t` et de la durée `D`)
const KINDS: &[(&str, f64, &str)] = &[
    ("whoosh", 0.8, "0.7*(random(0)*2-1)*pow(sin(PI*pow(t/D,0.7)),2)"),
    ("impact", 1.2, "0.9*sin(2*PI*(48+140*exp(-t*22))*t)*exp(-t*4.5)+0.35*(random(0)*2-1)*exp(-t*45)"),
    ("riser", 2.0, "pow(t/D,2.2)*(0.45*sin(2*PI*(180+2200*pow(t/D,2))*t)+0.35*(random(0)*2-1))"),
    ("pop", 0.15, "0.8*sin(2*PI*(260+900*exp(-t*28))*t)*exp(-t*30)"),
    ("clic", 0.06, "0.8*(random(0)*2-1)*exp(-t*160)"),
    ("ding", 1.2, "0.55*sin(2*PI*1320*t)*exp(-t*5)+0.25*sin(2*PI*1980*t)*exp(-t*7)+0.1*sin(2*PI*2640*t)*exp(-t*9)"),
];
pub fn kinds() -> Vec<&'static str> { KINDS.iter().map(|k| k.0).collect() }

/// Fabrique un bruitage. `dur` (0,05 à 8 s) remplace la durée par défaut ; `name` (lettres, chiffres, tiret) remplace le nom (défaut : le genre).
#[tauri::command(async)]
pub fn studio_sfx(root: String, kind: String, dur: Option<f64>, name: Option<String>) -> Result<Made, String> {
    let (_, default, expr) = KINDS.iter().find(|k| k.0 == kind).ok_or_else(|| format!("Bruitage inconnu : {kind}. Choix : {}", kinds().join(", ")))?;
    let d = dur.filter(|x| x.is_finite()).unwrap_or(*default).clamp(0.05, 8.0);
    let base: String = name.unwrap_or_else(|| kind.clone()).chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(40).collect();
    let base = if base.is_empty() { kind.clone() } else { base };
    let dir = std::path::Path::new(&root).join("sons").join("bruitages");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut out = dir.join(format!("{base}.wav")); let mut n = 2;
    while out.exists() { out = dir.join(format!("{base}-{n}.wav")); n += 1; }
    let e = expr.replace('D', &format!("{d:.3}"));
    let o = crate::studio::cmd("ffmpeg").args(["-v", "error", "-f", "lavfi", "-i", &format!("aevalsrc='{e}':s=48000:d={d:.3}"), "-af", "alimiter=limit=0.9,afade=t=in:st=0:d=0.002", "-ac", "2", "-c:a", "pcm_s16le"]).arg(&out).output().map_err(|_| "ffmpeg introuvable : installe ffmpeg et relance Vaultimate".to_string())?;
    if !o.status.success() { let _ = std::fs::remove_file(&out); return Err(format!("ffmpeg a échoué : {}", String::from_utf8_lossy(&o.stderr).trim())); }
    Ok(Made { path: format!("sons/bruitages/{}", out.file_name().unwrap().to_string_lossy()), seconds: d })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bruitages_reels() {
        let dir = std::env::temp_dir().join(format!("sfx{}", std::process::id())); let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
        let root = dir.to_string_lossy().to_string();
        for k in kinds() {
            let m = studio_sfx(root.clone(), k.to_string(), None, None).unwrap();
            assert_eq!(m.path, format!("sons/bruitages/{k}.wav"));
            let p = crate::studio::studio_probe(root.clone(), m.path.clone()).unwrap();
            assert!(p.audio && (p.duration - m.seconds).abs() < 0.1, "{k}: {:?}", p);
            // un vrai son : niveau mesuré entre -40 et 0 dBFS crête
            let o = crate::studio::cmd("ffmpeg").args(["-v", "info", "-i"]).arg(dir.join(&m.path)).args(["-af", "volumedetect", "-f", "null", "-"]).output().unwrap();
            let log = String::from_utf8_lossy(&o.stderr).to_string();
            let max: f64 = log.lines().find(|l| l.contains("max_volume")).and_then(|l| l.split("max_volume:").nth(1)).and_then(|x| x.trim().trim_end_matches(" dB").parse().ok()).expect("niveau");
            assert!(max > -30.0 && max <= 0.0, "{k}: crête {max} dB");
        }
        // jamais par-dessus : le deuxième du même genre prend un autre nom ; durée bornée ; nom nettoyé
        assert_eq!(studio_sfx(root.clone(), "pop".into(), Some(0.3), None).unwrap().path, "sons/bruitages/pop-2.wav");
        assert_eq!(studio_sfx(root.clone(), "ding".into(), Some(99.0), Some("../mon ding!".into())).unwrap().seconds, 8.0);
        assert!(dir.join("sons/bruitages/mondin.wav").exists() || dir.join("sons/bruitages/mondin-2.wav").exists() || std::fs::read_dir(dir.join("sons/bruitages")).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().starts_with("mon")));
        assert!(studio_sfx(root.clone(), "rm -rf".into(), None, None).is_err());
    }
}
