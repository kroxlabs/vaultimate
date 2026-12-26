//! Analyse du PC avant de proposer un modèle d'IA local : mémoire, place libre, processeur, cartes graphiques.
//! Lecture seule : rien n'est installé ni écrit. Les chiffres servent au verdict du Store IA (iaStore.ts).
use serde::Serialize;
use std::process::{Command, Stdio};

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Gpu {
    pub name: String,
    /// mémoire graphique en Go ; absente quand le système ne la donne pas de façon fiable
    pub vram_gb: Option<f64>,
    /// « nvidia », « amd », « intel », « apple » ou « autre » : décide du moteur (CUDA, Vulkan, Metal)
    pub vendor: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct Hardware {
    pub os: String,
    pub cpu: String,
    pub cores: usize,
    pub ram_gb: f64,
    pub disk_free_gb: f64,
    /// dossier dont on a mesuré la place libre
    pub disk_path: String,
    pub gpus: Vec<Gpu>,
}

const GB: f64 = 1024.0 * 1024.0 * 1024.0;
fn gb(bytes: u64) -> f64 { ((bytes as f64 / GB) * 10.0).round() / 10.0 }

pub fn vendor_of(name: &str) -> &'static str {
    let n = name.to_lowercase();
    if n.contains("nvidia") || n.contains("geforce") || n.contains("rtx") || n.contains("quadro") { "nvidia" }
    else if n.contains("amd") || n.contains("radeon") || n.contains("ati ") { "amd" }
    else if n.contains("intel") || n.contains("iris") || n.contains("uhd") || n.contains("arc") { "intel" }
    else if n.contains("apple") { "apple" }
    else { "autre" }
}

/// Sortie de `nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits` : « NVIDIA GeForce RTX 3070, 8192 » (Mo).
pub fn parse_nvidia(out: &str) -> Vec<Gpu> {
    out.lines().filter_map(|l| {
        let (name, mem) = l.rsplit_once(',')?;
        let mb: f64 = mem.trim().parse().ok()?;
        let name = name.trim(); if name.is_empty() { return None; }
        Some(Gpu { name: name.to_string(), vram_gb: Some(((mb / 1024.0) * 10.0).round() / 10.0), vendor: "nvidia".into() })
    }).collect()
}
/// Sortie de la liste des cartes de Windows (une par ligne : « nom|octets ») : l'octet est plafonné à 4 Go par le système, donc ignoré au-dessus.
pub fn parse_video(out: &str) -> Vec<Gpu> {
    out.lines().filter_map(|l| {
        let l = l.trim(); if l.is_empty() { return None; }
        let (name, mem) = l.rsplit_once('|').unwrap_or((l, ""));
        let name = name.trim(); if name.is_empty() || name.to_lowercase().contains("basic") || name.to_lowercase().contains("remote") || name.to_lowercase().contains("virtual") { return None; }
        let bytes: Option<u64> = mem.trim().parse().ok();
        // 4 Go ou plus : valeur plafonnée par l'API, pas la vraie mémoire
        let vram = bytes.filter(|b| *b > 0 && *b < 4_000_000_000).map(gb);
        Some(Gpu { name: name.to_string(), vram_gb: vram, vendor: vendor_of(name).into() })
    }).collect()
}

fn run(cmd: &str, args: &[&str]) -> Option<String> {
    let mut c = Command::new(cmd); c.args(args).stdin(Stdio::null()).stderr(Stdio::null());
    crate::models::quiet_cmd(&mut c);
    let o = c.output().ok()?; if !o.status.success() { return None; }
    Some(String::from_utf8_lossy(&o.stdout).to_string())
}

fn gpus() -> Vec<Gpu> {
    let mut list = run("nvidia-smi", &["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]).map(|o| parse_nvidia(&o)).unwrap_or_default();
    #[cfg(windows)]
    {
        let other = run("powershell", &["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name + '|' + $_.AdapterRAM }"]).map(|o| parse_video(&o)).unwrap_or_default();
        for g in other { if !list.iter().any(|x| g.name.to_lowercase().contains(&x.name.to_lowercase()) || x.name.to_lowercase().contains(&g.name.to_lowercase())) { list.push(g); } }
    }
    #[cfg(target_os = "macos")]
    if list.is_empty() { if let Some(o) = run("sysctl", &["-n", "machdep.cpu.brand_string"]) { if o.to_lowercase().contains("apple") { list.push(Gpu { name: o.trim().to_string(), vram_gb: None, vendor: "apple".into() }); } } }
    list
}

#[cfg(windows)]
fn memory_bytes() -> Option<u64> {
    #[repr(C)] struct Status { len: u32, load: u32, total: u64, avail: u64, tpage: u64, apage: u64, tvirt: u64, avirt: u64, ext: u64 }
    extern "system" { fn GlobalMemoryStatusEx(s: *mut Status) -> i32; }
    let mut s = Status { len: std::mem::size_of::<Status>() as u32, load: 0, total: 0, avail: 0, tpage: 0, apage: 0, tvirt: 0, avirt: 0, ext: 0 };
    if unsafe { GlobalMemoryStatusEx(&mut s) } != 0 { Some(s.total) } else { None }
}
#[cfg(not(windows))]
fn memory_bytes() -> Option<u64> {
    if let Ok(t) = std::fs::read_to_string("/proc/meminfo") {
        let kb = t.lines().find(|l| l.starts_with("MemTotal:"))?.split_whitespace().nth(1)?.parse::<u64>().ok()?; return Some(kb * 1024);
    }
    run("sysctl", &["-n", "hw.memsize"])?.trim().parse().ok()
}

#[cfg(windows)]
fn free_bytes(dir: &std::path::Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    extern "system" { fn GetDiskFreeSpaceExW(dir: *const u16, avail: *mut u64, total: *mut u64, free: *mut u64) -> i32; }
    let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let (mut avail, mut total, mut free) = (0u64, 0u64, 0u64);
    if unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut avail, &mut total, &mut free) } != 0 { Some(avail) } else { None }
}
#[cfg(not(windows))]
fn free_bytes(dir: &std::path::Path) -> Option<u64> {
    let o = run("df", &["-Pk", &dir.to_string_lossy()])?;
    let kb: u64 = o.lines().nth(1)?.split_whitespace().nth(3)?.parse().ok()?; Some(kb * 1024)
}

fn cpu_name() -> String {
    if let Ok(n) = std::env::var("PROCESSOR_IDENTIFIER") { return n; }
    if let Ok(t) = std::fs::read_to_string("/proc/cpuinfo") { if let Some(l) = t.lines().find(|l| l.starts_with("model name")) { if let Some((_, v)) = l.split_once(':') { return v.trim().to_string(); } } }
    run("sysctl", &["-n", "machdep.cpu.brand_string"]).map(|s| s.trim().to_string()).unwrap_or_else(|| "processeur inconnu".into())
}

/// Dossier où les modèles seront rangés : celui de l'appli, jamais le vault de l'utilisateur.
fn models_dir(app: &tauri::AppHandle) -> std::path::PathBuf {
    use tauri::Manager;
    app.path().app_local_data_dir().unwrap_or_else(|_| std::env::temp_dir()).join("ia-locale")
}

pub fn scan(dir: &std::path::Path) -> Hardware {
    // la place libre se lit sur le premier dossier existant en remontant (le dossier des modèles n'existe pas avant la première installation)
    let mut probe = dir.to_path_buf(); while !probe.exists() { if !probe.pop() { break; } }
    Hardware {
        os: std::env::consts::OS.to_string(), cpu: cpu_name(),
        cores: std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1),
        ram_gb: memory_bytes().map(gb).unwrap_or(0.0),
        disk_free_gb: free_bytes(&probe).map(gb).unwrap_or(0.0),
        disk_path: dir.to_string_lossy().to_string(), gpus: gpus(),
    }
}

/// Lit le matériel de ce PC (lecture seule, quelques secondes au plus à cause de la liste des cartes graphiques).
#[tauri::command]
pub async fn hardware_scan(app: tauri::AppHandle) -> Result<Hardware, String> {
    let dir = models_dir(&app);
    tauri::async_runtime::spawn_blocking(move || scan(&dir)).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nvidia_smi_donne_le_nom_et_la_memoire_en_go() {
        let g = parse_nvidia("NVIDIA GeForce RTX 3070, 8192\nNVIDIA RTX PRO 4000 Blackwell, 24467\n");
        assert_eq!(g.len(), 2);
        assert_eq!(g[0], Gpu { name: "NVIDIA GeForce RTX 3070".into(), vram_gb: Some(8.0), vendor: "nvidia".into() });
        assert_eq!(g[1].vram_gb, Some(23.9));
        assert!(parse_nvidia("").is_empty() && parse_nvidia("pas de carte").is_empty());
    }

    #[test]
    fn la_liste_windows_ignore_les_pilotes_virtuels_et_les_valeurs_plafonnees() {
        let g = parse_video("Intel(R) UHD Graphics 770|1073741824\nAMD Radeon RX 7800 XT|4293918720\nMicrosoft Basic Display Adapter|0\nParsec Virtual Display Adapter|0\n");
        assert_eq!(g.len(), 2, "{g:?}");
        assert_eq!((g[0].vendor.as_str(), g[0].vram_gb), ("intel", Some(1.0)));
        assert_eq!((g[1].vendor.as_str(), g[1].vram_gb), ("amd", None), "4 Go ou plus : la valeur du système est plafonnée, on ne la croit pas");
    }

    #[test]
    fn le_fabricant_decide_du_moteur() {
        for (n, v) in [("NVIDIA GeForce RTX 4090", "nvidia"), ("AMD Radeon 780M", "amd"), ("Intel(R) Arc(TM) A770", "intel"), ("Apple M5 Max", "apple"), ("Matrox G200", "autre")] { assert_eq!(vendor_of(n), v, "{n}"); }
    }

    #[test]
    fn ce_pc_est_lu_sans_rien_ecrire() {
        let dir = std::env::temp_dir().join(format!("hw{}", std::process::id())).join("ia-locale");
        let h = scan(&dir);
        assert!(h.ram_gb > 0.5, "mémoire lue : {}", h.ram_gb);
        assert!(h.disk_free_gb > 0.1, "place libre lue : {}", h.disk_free_gb);
        assert!(h.cores >= 1);
        assert!(!dir.exists(), "l'analyse ne crée aucun dossier");
    }
}
