//! Le texte d'un fichier joint à une note, pour que l'IA puisse le lire : PDF, Word, Excel, PowerPoint, OpenDocument, texte brut.
//! Lecture seule, dans le vault, par morceaux (l'IA demande la suite avec `offset`). Un PDF scanné (une image) n'a pas de texte : il est dit tel quel.
use serde::Serialize;
use std::io::Read;

const MAX_FILE: u64 = 100_000_000;
/// Un fichier de l'archive (Word, Excel…) décompressé ne dépasse pas ça : garde contre une archive piégée.
const MAX_ENTRY: u64 = 40_000_000;
const MAX_OUT: usize = 2_000_000;
pub const CHUNK: usize = 30_000;

#[derive(Serialize)]
pub struct AttachText {
    pub text: String,
    /// Nombre total de caractères du texte extrait.
    pub total: usize,
    /// Reste-t-il du texte après ce morceau ?
    pub more: bool,
    /// Ce qui limite la lecture (scan sans texte, format sans lecteur…), vide sinon.
    pub note: String,
}

fn entities(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        o.push_str(&rest[..i]);
        let after = &rest[i + 1..];
        match after.find(';').filter(|j| *j <= 8) {
            Some(j) => {
                let name = &after[..j];
                let ch = match name {
                    "amp" => Some('&'), "lt" => Some('<'), "gt" => Some('>'), "quot" => Some('"'), "apos" => Some('\''),
                    n if n.starts_with("#x") => u32::from_str_radix(&n[2..], 16).ok().and_then(char::from_u32),
                    n if n.starts_with('#') => n[1..].parse::<u32>().ok().and_then(char::from_u32),
                    _ => None,
                };
                match ch { Some(c) => { o.push(c); rest = &after[j + 1..]; } None => { o.push('&'); rest = after; } }
            }
            None => { o.push('&'); rest = after; }
        }
    }
    o.push_str(rest);
    o
}

/// Texte d'un document XML : on ne garde que le contenu des balises de `text_tags` (tout, si la liste est vide) ; `breaks` ferment un paragraphe.
fn xml_text(xml: &str, text_tags: &[&str], breaks: &[&str], tabs: &[&str]) -> String {
    let mut out = String::new();
    let mut depth_in_text = 0usize;
    let mut rest = xml;
    while let Some(i) = rest.find('<') {
        let (before, after) = rest.split_at(i);
        if (text_tags.is_empty() || depth_in_text > 0) && !before.is_empty() { out.push_str(&entities(before)); }
        let Some(j) = after.find('>') else { break };
        let tag = &after[1..j];
        rest = &after[j + 1..];
        if tag.starts_with('?') || tag.starts_with('!') { continue; }
        let closing = tag.starts_with('/');
        let name = tag.trim_start_matches('/').split(|c: char| c.is_whitespace() || c == '/').next().unwrap_or("");
        let selfclose = tag.ends_with('/');
        if text_tags.contains(&name) && !selfclose { if closing { depth_in_text = depth_in_text.saturating_sub(1); } else { depth_in_text += 1; } }
        if (closing || selfclose) && breaks.contains(&name) { if !out.ends_with('\n') { out.push('\n'); } }
        if !closing && tabs.contains(&name) { out.push('\t'); }
        if out.len() > MAX_OUT * 2 { break; }
    }
    out
}

fn entry(z: &mut zip::ZipArchive<std::fs::File>, name: &str) -> Option<String> {
    let f = z.by_name(name).ok()?;
    if f.size() > MAX_ENTRY { return None; }
    let mut s = String::new();
    f.take(MAX_ENTRY).read_to_string(&mut s).ok()?;
    Some(s)
}
fn names(z: &zip::ZipArchive<std::fs::File>, prefix: &str, suffix: &str) -> Vec<String> {
    let mut v: Vec<String> = z.file_names().filter_map(|n| n.ok().map(|c| c.to_string())).filter(|n| n.starts_with(prefix) && n.ends_with(suffix)).collect();
    // slide2 avant slide10 : tri par le numéro
    v.sort_by_key(|n| (n.len(), n.clone()));
    v
}

fn docx(z: &mut zip::ZipArchive<std::fs::File>) -> Result<String, String> {
    let x = entry(z, "word/document.xml").ok_or("document.xml introuvable : ce n'est pas un .docx lisible")?;
    Ok(xml_text(&x, &["w:t"], &["w:p", "w:tr"], &["w:tab", "w:tc"]))
}
fn pptx(z: &mut zip::ZipArchive<std::fs::File>) -> Result<String, String> {
    let slides = names(z, "ppt/slides/slide", ".xml");
    if slides.is_empty() { return Err("aucune diapositive trouvée : ce n'est pas un .pptx lisible".into()); }
    let mut out = String::new();
    for (i, n) in slides.iter().enumerate() {
        let Some(x) = entry(z, n) else { continue };
        out.push_str(&format!("--- Diapositive {} ---\n{}\n", i + 1, xml_text(&x, &["a:t"], &["a:p"], &[])));
    }
    Ok(out)
}
fn col_index(cell_ref: &str) -> usize {
    cell_ref.bytes().take_while(|b| b.is_ascii_alphabetic()).fold(0usize, |a, b| a * 26 + (b.to_ascii_uppercase() - b'A' + 1) as usize).saturating_sub(1)
}
fn xlsx(z: &mut zip::ZipArchive<std::fs::File>) -> Result<String, String> {
    let shared: Vec<String> = match entry(z, "xl/sharedStrings.xml") {
        Some(x) => x.split("<si").skip(1).map(|si| xml_text(si, &["t"], &[], &[])).collect(),
        None => vec![],
    };
    let sheets = names(z, "xl/worksheets/sheet", ".xml");
    if sheets.is_empty() { return Err("aucune feuille trouvée : ce n'est pas un .xlsx lisible".into()); }
    let mut out = String::new();
    for (i, n) in sheets.iter().enumerate() {
        let Some(x) = entry(z, n) else { continue };
        out.push_str(&format!("--- Feuille {} ---\n", i + 1));
        for row in x.split("<row").skip(1).take(5000) {
            let mut cells: Vec<String> = vec![];
            for c in row.split("<c ").skip(1) {
                let head = c.split('>').next().unwrap_or("");
                let attr = |k: &str| head.split(&format!("{k}=\"")).nth(1).and_then(|r| r.split('"').next()).unwrap_or("");
                let at = col_index(attr("r"));
                let body = c.split("</c>").next().unwrap_or("");
                let v = body.split("<v>").nth(1).and_then(|r| r.split("</v>").next()).unwrap_or("");
                let inline = if body.contains("<is>") { xml_text(body, &["t"], &[], &[]) } else { String::new() };
                let val = match attr("t") { "s" => v.trim().parse::<usize>().ok().and_then(|k| shared.get(k).cloned()).unwrap_or_default(), "inlineStr" => inline, _ => entities(v) };
                while cells.len() < at { cells.push(String::new()); }
                cells.push(val);
            }
            while cells.last().is_some_and(|c| c.is_empty()) { cells.pop(); }
            if !cells.is_empty() { out.push_str(&cells.join("\t")); out.push('\n'); }
        }
    }
    Ok(out)
}
fn odf(z: &mut zip::ZipArchive<std::fs::File>) -> Result<String, String> {
    let x = entry(z, "content.xml").ok_or("content.xml introuvable : ce n'est pas un fichier OpenDocument lisible")?;
    Ok(xml_text(&x, &[], &["text:p", "text:h", "table:table-row"], &["text:tab", "table:table-cell"]))
}
fn pdf(bytes: &[u8]) -> Result<(String, String), String> {
    let doc = lopdf::Document::load_mem(bytes).map_err(|e| format!("pdf illisible : {e}"))?;
    if doc.is_encrypted() { return Ok((String::new(), "PDF protégé par un mot de passe : le texte n'est pas lisible.".into())); }
    let pages: Vec<u32> = doc.get_pages().keys().copied().collect();
    let mut out = String::new();
    for (i, p) in pages.iter().enumerate() {
        let t = doc.extract_text(&[*p]).unwrap_or_default();
        let t = t.trim();
        if !t.is_empty() { out.push_str(&format!("--- Page {} ---\n{}\n", i + 1, t)); }
        if out.len() > MAX_OUT * 2 { break; }
    }
    let note = if out.trim().is_empty() { format!("PDF de {} page(s) sans texte : probablement un scan (une image). Il faudrait un OCR, pas branché ici.", pages.len()) } else { String::new() };
    Ok((out, note))
}

/// Extrait le texte complet d'un fichier d'après son extension.
pub fn extract(path: &std::path::Path) -> Result<(String, String), String> {
    let meta = path.metadata().map_err(|e| e.to_string())?;
    if meta.len() > MAX_FILE { return Err("fichier trop lourd (100 Mo au plus)".into()); }
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let zip_of = || -> Result<zip::ZipArchive<std::fs::File>, String> { zip::ZipArchive::new(std::fs::File::open(path).map_err(|e| e.to_string())?).map_err(|e| format!("archive illisible : {e}")) };
    let (text, note) = match ext.as_str() {
        "txt" | "csv" | "tsv" | "json" | "xml" | "log" | "yaml" | "yml" | "toml" | "ini" => (String::from_utf8_lossy(&std::fs::read(path).map_err(|e| e.to_string())?).to_string(), String::new()),
        "pdf" => pdf(&std::fs::read(path).map_err(|e| e.to_string())?)?,
        "docx" => (docx(&mut zip_of()?)?, String::new()),
        "pptx" => (pptx(&mut zip_of()?)?, String::new()),
        "xlsx" => (xlsx(&mut zip_of()?)?, String::new()),
        "odt" | "ods" | "odp" => (odf(&mut zip_of()?)?, String::new()),
        "doc" | "xls" | "ppt" => return Err(format!("le format .{ext} (ancien Office) n'est pas lu : enregistre-le en .{}x", ext)),
        "rtf" | "pages" | "key" => return Err(format!("le format .{ext} n'est pas lu : exporte-le en PDF ou en .docx")),
        _ => return Err(format!("pas de lecteur de texte pour .{ext} (pdf, docx, xlsx, pptx, odt, ods, odp, txt, csv)")),
    };
    Ok((text, note))
}

/// Un morceau du texte (`offset` en caractères). La coupe se fait sur une fin de ligne quand c'est possible.
pub fn slice(full: &str, offset: usize, note: String) -> AttachText {
    let chars: Vec<char> = full.chars().collect();
    let total = chars.len().min(MAX_OUT);
    let start = offset.min(total);
    let mut end = (start + CHUNK).min(total);
    if end < total { if let Some(p) = chars[start..end].iter().rposition(|c| *c == '\n') { if p > CHUNK / 2 { end = start + p + 1; } } }
    AttachText { text: chars[start..end].iter().collect(), total, more: end < total, note }
}

#[tauri::command(async)]
pub fn attach_text(root: String, path: String, offset: Option<usize>) -> Result<AttachText, String> {
    let p = crate::attach::existing_path(&root, &path)?;
    let (text, note) = extract(&p)?;
    let note = if text.chars().count() > MAX_OUT { format!("{note} Texte coupé à {MAX_OUT} caractères.").trim().to_string() } else { note };
    Ok(slice(&text, offset.unwrap_or(0), note))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    fn tmp(tag: &str) -> std::path::PathBuf { let d = std::env::temp_dir().join(format!("atxt-{tag}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }
    fn make_zip(path: &std::path::Path, files: &[(&str, &str)]) {
        let mut w = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
        for (n, c) in files { w.start_file(*n, zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored)).unwrap(); w.write_all(c.as_bytes()).unwrap(); }
        w.finish().unwrap();
    }
    #[test]
    fn entites_et_balises() {
        assert_eq!(entities("a &amp; b &lt;c&gt; &#233; &#xE9; &inconnu; fin"), "a & b <c> é é &inconnu; fin");
        assert_eq!(xml_text("<w:p><w:r><w:t>Bonjour</w:t></w:r><w:r><w:tab/><w:t xml:space=\"preserve\"> le monde</w:t></w:r></w:p><w:p><w:t>Deux</w:t></w:p>", &["w:t"], &["w:p"], &["w:tab"]), "Bonjour\t le monde\nDeux\n");
        assert_eq!(col_index("A1"), 0); assert_eq!(col_index("C7"), 2); assert_eq!(col_index("AA3"), 26);
    }
    #[test]
    fn lit_word_excel_powerpoint_et_opendocument() {
        let d = tmp("office");
        make_zip(&d.join("a.docx"), &[("word/document.xml", "<w:document><w:body><w:p><w:r><w:t>Titre du contrat</w:t></w:r></w:p><w:p><w:r><w:t>Article 1 &amp; suivants</w:t></w:r></w:p></w:body></w:document>")]);
        let (t, _) = extract(&d.join("a.docx")).unwrap(); assert_eq!(t, "Titre du contrat\nArticle 1 & suivants\n");
        make_zip(&d.join("b.xlsx"), &[
            ("xl/sharedStrings.xml", "<sst><si><t>Produit</t></si><si><t>Prix</t></si><si><t>Café</t></si></sst>"),
            ("xl/worksheets/sheet1.xml", "<worksheet><sheetData><row r=\"1\"><c r=\"A1\" t=\"s\"><v>0</v></c><c r=\"B1\" t=\"s\"><v>1</v></c></row><row r=\"2\"><c r=\"A2\" t=\"s\"><v>2</v></c><c r=\"C2\"><v>3.5</v></c></row></sheetData></worksheet>"),
        ]);
        let (t, _) = extract(&d.join("b.xlsx")).unwrap(); assert_eq!(t, "--- Feuille 1 ---\nProduit\tPrix\nCafé\t\t3.5\n");
        make_zip(&d.join("c.pptx"), &[("ppt/slides/slide1.xml", "<p:sld><a:p><a:r><a:t>Bienvenue</a:t></a:r></a:p></p:sld>"), ("ppt/slides/slide2.xml", "<p:sld><a:p><a:r><a:t>Plan</a:t></a:r></a:p></p:sld>")]);
        let (t, _) = extract(&d.join("c.pptx")).unwrap(); assert!(t.contains("--- Diapositive 1 ---\nBienvenue") && t.contains("--- Diapositive 2 ---\nPlan"), "{t}");
        make_zip(&d.join("d.odt"), &[("content.xml", "<office:document-content><office:body><office:text><text:h>Chapitre</text:h><text:p>Un paragraphe.</text:p></office:text></office:body></office:document-content>")]);
        let (t, _) = extract(&d.join("d.odt")).unwrap(); assert_eq!(t, "Chapitre\nUn paragraphe.\n");
        std::fs::write(d.join("e.txt"), "ligne 1\nligne 2").unwrap(); assert_eq!(extract(&d.join("e.txt")).unwrap().0, "ligne 1\nligne 2");
        assert!(extract(&d.join("a.docx")).is_ok());
        std::fs::write(d.join("f.docx"), b"pas une archive").unwrap(); assert!(extract(&d.join("f.docx")).is_err());
        std::fs::write(d.join("g.doc"), b"x").unwrap(); assert!(extract(&d.join("g.doc")).unwrap_err().contains(".docx"));
        let _ = std::fs::remove_dir_all(&d);
    }
    /// Un PDF d'une page, écrit à la main avec ses positions (xref) calculées.
    fn tiny_pdf(text: &str) -> Vec<u8> {
        let stream = format!("BT /F1 18 Tf 72 700 Td ({text}) Tj ET");
        let objs = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>".to_string(),
            format!("<< /Length {} >>\nstream\n{stream}\nendstream", stream.len()),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_string(),
        ];
        let mut out = b"%PDF-1.4\n".to_vec(); let mut offs = vec![];
        for (i, o) in objs.iter().enumerate() { offs.push(out.len()); out.extend(format!("{} 0 obj\n{o}\nendobj\n", i + 1).bytes()); }
        let xref = out.len();
        out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objs.len() + 1).bytes());
        for o in &offs { out.extend(format!("{o:010} 00000 n \n").bytes()); }
        out.extend(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objs.len() + 1).bytes());
        out
    }
    #[test]
    fn lit_le_texte_d_un_pdf_et_dit_quand_il_n_y_en_a_pas() {
        let d = tmp("pdf");
        std::fs::write(d.join("a.pdf"), tiny_pdf("Facture 2026 numero 42")).unwrap();
        let (t, note) = extract(&d.join("a.pdf")).unwrap();
        assert!(t.contains("Facture 2026 numero 42"), "{t:?}"); assert!(note.is_empty());
        std::fs::write(d.join("vide.pdf"), tiny_pdf("")).unwrap();
        let (t, note) = extract(&d.join("vide.pdf")).unwrap(); assert!(t.trim().is_empty() && note.contains("scan"), "{t:?} {note}");
        std::fs::write(d.join("faux.pdf"), b"%PDF-1.4 rien du tout").unwrap(); assert!(extract(&d.join("faux.pdf")).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }
    #[test]
    fn le_texte_se_lit_par_morceaux_coupes_sur_une_fin_de_ligne() {
        let full: String = (0..5000).map(|i| format!("ligne {i}\n")).collect();
        let a = slice(&full, 0, String::new());
        assert!(a.more && a.text.ends_with('\n') && a.text.chars().count() <= CHUNK && a.total == full.chars().count());
        let b = slice(&full, a.text.chars().count(), String::new());
        assert!(b.text.starts_with(&format!("ligne {}\n", a.text.lines().count())), "la suite reprend là où le premier morceau s'arrête");
        let last = slice(&full, full.chars().count() - 10, String::new()); assert!(!last.more);
        assert_eq!(slice("abc", 99, String::new()).text, "");
    }
}
