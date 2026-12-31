//! Le chat du CLI avec un compte (Claude Code, Codex) : le programme du compte est lancé sur la machine, avec les seuls outils de Vaultimate,
//! et sa sortie (une ligne JSON par événement) est relayée au CLI en flux (SSE). Le jeton de l'agent ne quitte jamais cette machine
//! et n'apparaît dans aucune ligne relayée.

use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdout, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Une conversation est coupée au bout de ce temps : ni un programme oublié, ni un outil bloqué ne tournent indéfiniment.
const LIMIT: Duration = Duration::from_secs(15 * 60);

/// Un événement SSE sur une ligne.
pub fn frame(event: &str, data: &str) -> String {
    if event.is_empty() { format!("data: {data}\n\n") } else { format!("event: {event}\ndata: {data}\n\n") }
}

/// Le flux relayé : chaque ligne de sortie du programme devient un événement, puis un événement « exit » dit comment il s'est terminé.
pub struct Stream {
    child: Arc<Mutex<Option<Child>>>,
    out: BufReader<ChildStdout>,
    pending: Vec<u8>,
    pos: usize,
    done: bool,
    err: Arc<Mutex<String>>,
    cleanup: Vec<PathBuf>,
    secret: String,
}

impl Stream {
    /// Lance `cmd` : `input` est écrit sur son entrée (qui est ensuite fermée), `cleanup` sont des fichiers à effacer à la fin.
    pub fn spawn(mut cmd: Command, input: &str, cleanup: Vec<PathBuf>, secret: &str) -> Result<Stream, String> {
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => { for f in &cleanup { let _ = std::fs::remove_file(f); } return Err(format!("Impossible de lancer le programme du compte : {e}")); }
        };
        if let Some(mut stdin) = child.stdin.take() {
            let text = input.to_string();
            // Écrit à part : un programme qui ne lit pas son entrée ne doit pas bloquer l'application.
            std::thread::spawn(move || { let _ = stdin.write_all(text.as_bytes()); });
        }
        let out = BufReader::new(child.stdout.take().ok_or("sortie du programme indisponible")?);
        let err = Arc::new(Mutex::new(String::new()));
        if let Some(mut e) = child.stderr.take() {
            let sink = err.clone();
            std::thread::spawn(move || { let mut s = String::new(); let _ = e.by_ref().take(64 * 1024).read_to_string(&mut s); if let Ok(mut g) = sink.lock() { *g = s; } });
        }
        let child = Arc::new(Mutex::new(Some(child)));
        let guard = child.clone();
        std::thread::spawn(move || {
            std::thread::sleep(LIMIT);
            if let Ok(mut g) = guard.lock() { if let Some(c) = g.as_mut() { let _ = c.kill(); } }
        });
        Ok(Stream { child, out, pending: Vec::new(), pos: 0, done: false, err, cleanup, secret: secret.to_string() })
    }

    fn push(&mut self, text: String) { self.pending = text.into_bytes(); self.pos = 0; }

    fn finish(&mut self) {
        self.done = true;
        let code = self.child.lock().ok().and_then(|mut g| g.take()).and_then(|mut c| { let _ = c.wait(); c.try_wait().ok().flatten() }).and_then(|s| s.code());
        // Le flux d'erreur finit de se lire avec le programme.
        std::thread::sleep(Duration::from_millis(50));
        let stderr = self.err.lock().map(|g| g.clone()).unwrap_or_default();
        let stderr: String = crate::connect::clean(&stderr, &self.secret).chars().take(600).collect();
        self.push(frame("exit", &serde_json::json!({ "code": code, "stderr": stderr }).to_string()));
    }
}

impl Read for Stream {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        loop {
            if self.pos < self.pending.len() {
                let n = (self.pending.len() - self.pos).min(buf.len());
                buf[..n].copy_from_slice(&self.pending[self.pos..self.pos + n]);
                self.pos += n;
                return Ok(n);
            }
            if self.done { return Ok(0); }
            let mut line = String::new();
            match self.out.read_line(&mut line) {
                Ok(0) | Err(_) => self.finish(),
                Ok(_) => {
                    let line = crate::connect::clean(line.trim_end_matches(['\r', '\n']), &self.secret);
                    if !line.trim().is_empty() { self.push(frame("", &line)); }
                }
            }
        }
    }
}

impl Drop for Stream {
    fn drop(&mut self) {
        if let Ok(mut g) = self.child.lock() { if let Some(c) = g.as_mut() { let _ = c.kill(); let _ = c.wait(); } }
        for f in &self.cleanup { let _ = std::fs::remove_file(f); }
    }
}

/* ---------- les deux comptes ---------- */

/// Les arguments de Claude Code pour un tour de chat en flux : aucun outil intégré, aucun autre serveur, aucun réglage de la personne ;
/// le message est lu sur l'entrée, jamais sur la ligne de commande. `resume` reprend la conversation d'un tour précédent.
pub fn claude_args(config: &str, model: &str, resume: &str) -> Vec<String> {
    let mut a: Vec<String> = ["-p", "--mcp-config", config, "--strict-mcp-config", "--tools", "", "--allowedTools", "mcp__vaultimate", "--setting-sources", "", "--output-format", "stream-json", "--verbose", "--include-partial-messages"]
        .iter().map(|s| s.to_string()).collect();
    if !resume.is_empty() { a.push("--resume".into()); a.push(resume.into()); }
    if !model.is_empty() { a.push("--model".into()); a.push(model.into()); }
    a
}

/// Une conversation reprise ne peut être qu'un identifiant : jamais une option déguisée.
pub fn valid_session(s: &str) -> bool { s.is_empty() || (s.len() <= 80 && !s.starts_with('-') && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')) }

/// Le nom d'un modèle passé à un programme : pas d'option déguisée non plus.
pub fn valid_model(s: &str) -> bool { s.len() <= 80 && !s.starts_with('-') && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.:/".contains(c)) }

fn quiet(c: &mut Command) { crate::models::quiet_cmd(c); }

/// Claude Code sur le compte de la personne. Renvoie la commande et les fichiers à effacer à la fin (la configuration porte le jeton).
pub fn claude_command(dir: &Path, url: &str, token: &str, model: &str, resume: &str) -> Result<(Command, Vec<PathBuf>), String> {
    let bin = crate::models::claude_bin().ok_or("Claude Code est introuvable sur cet ordinateur.")?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut id = [0u8; 8];
    getrandom::getrandom(&mut id).map_err(|e| e.to_string())?;
    let config = dir.join(format!("cli-mcp-{}.json", id.iter().map(|b| format!("{b:02x}")).collect::<String>()));
    let conf = json!({ "mcpServers": { "vaultimate": { "type": "http", "url": url, "headers": { "Authorization": format!("Bearer {token}") } } } });
    crate::write_private(&config, &conf.to_string()).map_err(|e| e.to_string())?;
    let mut c = Command::new(bin);
    c.args(claude_args(&config.to_string_lossy(), model, resume)).current_dir(dir);
    // « Compte Claude » : l'abonnement, jamais une clé d'API qui traînerait dans l'environnement et serait facturée à part.
    for k in ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"] { c.env_remove(k); }
    quiet(&mut c);
    Ok((c, vec![config]))
}

/// Codex sur le compte ChatGPT : le message est lu sur l'entrée (« - »), le jeton passe par l'environnement.
pub fn codex_command(dir: &Path, url: &str, token: &str, model: &str) -> Result<Command, String> {
    let bin = crate::codex::bin().ok_or("Codex est introuvable sur cet ordinateur.")?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut c = Command::new(bin);
    c.args(crate::codex::exec_args("-", url, model)).current_dir(dir).env("VAULTIMATE_TOKEN", token);
    for k in ["OPENAI_API_KEY", "CODEX_API_KEY"] { c.env_remove(k); }
    quiet(&mut c);
    Ok(c)
}

/// Un tour de chat par compte. `body` : { account: "claude" | "codex", prompt, model?, session? }.
/// `url` et `token` sont ceux de l'agent du compte : ses droits sont ceux de ce nom, pas ceux de l'agent « cli ».
pub fn start(dir: &Path, url: &str, token: &str, body: &Value) -> Result<Box<dyn Read + Send>, String> {
    let text = |k: &str| body.get(k).and_then(|v| v.as_str()).unwrap_or("");
    let (prompt, model, session) = (text("prompt"), text("model"), text("session"));
    if prompt.trim().is_empty() { return Err("message vide".into()); }
    if prompt.len() > 400_000 { return Err("message trop long".into()); }
    if !valid_model(model) { return Err("nom de modèle refusé".into()); }
    if !valid_session(session) { return Err("identifiant de conversation refusé".into()); }
    let (cmd, cleanup) = match text("account") {
        "claude" => claude_command(dir, url, token, model, session)?,
        "codex" => (codex_command(dir, url, token, model)?, vec![]),
        _ => return Err("compte inconnu : claude ou codex".into()),
    };
    Ok(Box::new(Stream::spawn(cmd, prompt, cleanup, token)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn echo(lines: &[&str], code: i32) -> Command {
        if cfg!(windows) {
            let mut c = Command::new("cmd");
            c.arg("/C").arg(format!("{} & exit {code}", lines.iter().map(|l| format!("echo {l}")).collect::<Vec<_>>().join(" & ")));
            c
        } else {
            let mut c = Command::new("sh");
            c.arg("-c").arg(format!("{}; exit {code}", lines.iter().map(|l| format!("echo '{l}'")).collect::<Vec<_>>().join("; ")));
            c
        }
    }
    fn all(mut s: Stream) -> String { let mut t = String::new(); s.read_to_string(&mut t).unwrap(); t }

    #[test]
    fn chaque_ligne_devient_un_evenement_puis_la_fin_est_dite() {
        let text = all(Stream::spawn(echo(&["{a}", "{b}"], 0), "", vec![], "zzz").unwrap());
        assert!(text.starts_with("data: {a}\n\ndata: {b}\n\nevent: exit\n"), "{text}");
        assert!(text.contains("\"code\":0"), "{text}");
        let failed = all(Stream::spawn(echo(&["{x}"], 3), "", vec![], "zzz").unwrap());
        assert!(failed.contains("\"code\":3"), "{failed}");
    }

    #[test]
    fn le_jeton_n_apparait_dans_aucune_ligne_relayee() {
        let text = all(Stream::spawn(echo(&["{m: Bearer abcSECRETdef}"], 0), "", vec![], "abcSECRETdef").unwrap());
        assert!(!text.contains("abcSECRETdef"), "{text}");
    }

    #[test]
    fn un_programme_introuvable_est_dit_clairement_et_les_fichiers_temporaires_partent() {
        let f = std::env::temp_dir().join(format!("va-chatproc-{}.json", std::process::id()));
        std::fs::write(&f, "x").unwrap();
        let err = Stream::spawn(Command::new("programme-qui-n-existe-pas-xyz"), "", vec![f.clone()], "s").err().unwrap();
        assert!(err.contains("Impossible de lancer"), "{err}");
        assert!(!f.exists());
        let g = std::env::temp_dir().join(format!("va-chatproc-b-{}.json", std::process::id()));
        std::fs::write(&g, "x").unwrap();
        drop(Stream::spawn(echo(&["{}"], 0), "", vec![g.clone()], "s").unwrap());
        assert!(!g.exists(), "effacé à la fin du flux");
    }

    #[test]
    fn la_trame_sse() {
        assert_eq!(frame("", "{}"), "data: {}\n\n");
        assert_eq!(frame("exit", "{}"), "event: exit\ndata: {}\n\n");
    }

    #[test]
    fn les_arguments_de_claude_sont_ceux_d_un_travailleur_sans_outil_de_l_ordinateur() {
        let a = claude_args("c.json", "", "");
        assert!(a.windows(2).any(|w| w == ["--tools", ""]) && a.contains(&"--strict-mcp-config".to_string()) && a.windows(2).any(|w| w == ["--output-format", "stream-json"]));
        assert!(!a.contains(&"--resume".to_string()) && !a.contains(&"--model".to_string()));
        let b = claude_args("c.json", "m", "abc-1");
        assert!(b.windows(2).any(|w| w == ["--resume", "abc-1"]) && b.windows(2).any(|w| w == ["--model", "m"]));
    }

    #[test]
    fn identifiants_et_modeles_ne_deviennent_jamais_des_options() {
        assert!(valid_session("") && valid_session("0a950108-cb22-481f-b1ee-dbcbe47cfa41"));
        assert!(!valid_session("--dangerously") && !valid_session("a b") && !valid_session(&"x".repeat(81)));
        assert!(valid_model("claude-sonnet-5-5") && valid_model("gpt-5.5") && valid_model(""));
        assert!(!valid_model("--config") && !valid_model("a b") && !valid_model("x;y"));
    }

    #[test]
    fn un_tour_refuse_ce_qui_est_vide_ou_inconnu_avant_de_lancer_quoi_que_ce_soit() {
        let d = std::env::temp_dir();
        let err = |b: Value| start(&d, "http://127.0.0.1:1/mcp", "t", &b).err().unwrap();
        assert!(err(json!({ "account": "claude", "prompt": "  " })).contains("vide"));
        assert!(err(json!({ "account": "autre", "prompt": "salut" })).contains("inconnu"));
        assert!(err(json!({ "account": "claude", "prompt": "salut", "session": "--x" })).contains("refusé"));
        assert!(err(json!({ "account": "codex", "prompt": "salut", "model": "--x" })).contains("refusé"));
    }

    /// Essai à la main avec le vrai compte Claude Code (un message d'une ligne) : `cargo test --lib essai_reel_claude -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn essai_reel_claude() {
        let dir = std::env::temp_dir().join("va-chatproc-reel");
        let body = json!({ "account": "claude", "prompt": "Réponds exactement : ok", "session": "" });
        let mut r = start(&dir, "http://127.0.0.1:9/mcp?agent=claude", "jeton-d-essai-visible-nulle-part", &body).unwrap();
        let mut text = String::new();
        r.read_to_string(&mut text).unwrap();
        let kinds: Vec<&str> = text.lines().filter(|l| l.starts_with("data: ") || l.starts_with("event: ")).map(|l| &l[..l.len().min(60)]).collect();
        println!("{}", kinds.join("\n"));
        assert!(text.contains("text_delta") && text.contains("event: exit") && text.contains("\"code\":0"), "{text}");
        assert!(!text.contains("jeton-d-essai-visible-nulle-part"));
    }
}
