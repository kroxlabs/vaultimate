//! Connexion en un clic : inscrit Vaultimate dans Claude Code avec sa propre ligne de commande.
//! Le jeton passe directement du moteur à Claude Code et n'apparaît dans aucun message.

use std::path::PathBuf;
use std::process::{Command, Stdio};

pub fn add_args(url: &str, token: &str) -> Vec<String> {
    let mut a: Vec<String> = ["mcp", "add", "--transport", "http", "--scope", "user", "vaultimate", url, "--header"].iter().map(|s| s.to_string()).collect();
    a.push(format!("Authorization: Bearer {}", token));
    a
}

/// Message d'échec montré à l'écran : sans le jeton, et court.
pub fn clean(out: &str, token: &str) -> String {
    let hidden = if token.is_empty() { out.to_string() } else { out.replace(token, "***") };
    hidden.trim().chars().take(300).collect()
}

fn home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from)
}

/// Emplacements habituels : le PATH d'une application graphique n'est pas toujours celui du terminal.
fn candidates() -> Vec<PathBuf> {
    let mut v = vec![PathBuf::from("claude")];
    if let Some(h) = home() { v.push(h.join(".local").join("bin").join(if cfg!(windows) { "claude.exe" } else { "claude" })); }
    if let Some(a) = std::env::var_os("APPDATA") { v.push(PathBuf::from(a).join("npm").join("claude.cmd")); }
    v
}

fn run(bin: &PathBuf, args: &[String]) -> std::io::Result<(bool, String)> {
    let mut c = Command::new(bin);
    c.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(h) = home() { c.current_dir(h); }
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
    let o = c.output()?;
    Ok((o.status.success(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))))
}

pub fn register(url: &str, token: &str) -> Result<(), String> {
    let bin = candidates().into_iter().find(|b| run(b, &["--version".to_string()]).map(|r| r.0).unwrap_or(false))
        .ok_or_else(|| "Claude Code est introuvable sur cet ordinateur. Installe-le, ou utilise la configuration manuelle.".to_string())?;
    // Une ancienne inscription (jeton périmé) bloquerait l'ajout ; son absence n'est pas une erreur.
    for scope in ["local", "user"] {
        let args: Vec<String> = ["mcp", "remove", "vaultimate", "--scope", scope].iter().map(|s| s.to_string()).collect();
        let _ = run(&bin, &args);
    }
    match run(&bin, &add_args(url, token)) {
        Ok((true, _)) => Ok(()),
        Ok((false, out)) => Err(format!("Claude Code a refusé : {}", clean(&out, token))),
        Err(e) => Err(format!("Impossible de lancer Claude Code : {}", e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commande_complete_pour_tous_les_dossiers() {
        let a = add_args("http://127.0.0.1:47821/mcp?agent=claude-code", "abc");
        assert_eq!(a[..2], ["mcp".to_string(), "add".to_string()]);
        assert!(a.windows(2).any(|w| w[0] == "--scope" && w[1] == "user"));
        assert_eq!(a.last().unwrap(), "Authorization: Bearer abc");
    }

    #[test]
    fn le_jeton_ne_sort_pas_dans_les_erreurs() {
        assert_eq!(clean("erreur avec secret123 dedans\n", "secret123"), "erreur avec *** dedans");
    }
}
