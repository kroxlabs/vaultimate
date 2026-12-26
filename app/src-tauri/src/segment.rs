//! Détourage d'un sujet sur un fond quelconque, sans modèle ni clé : une séparation par couleurs façon « GrabCut allégé ».
//! On sait que le bord de l'image est du fond et que le sujet est (en gros) dans un cadre ; on apprend les couleurs du fond (k-moyennes),
//! on garde ce qui s'en éloigne, on raffine en apprenant aussi les couleurs du sujet, on nettoie (majorité, plus grande composante, trous bouchés).
//! Limite honnête : un sujet de la couleur de son fond n'est pas séparable ainsi, il faut alors un modèle (tâche `decoupe`).

type Rgb = [f32; 3];
fn dist(a: &Rgb, b: &Rgb) -> f32 { ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt() }

/// k-moyennes déterministes (centres initiaux répartis dans les échantillons triés par luminance).
pub fn kmeans(samples: &[Rgb], k: usize) -> Vec<Rgb> {
    if samples.is_empty() { return vec![]; }
    let k = k.min(samples.len()).max(1);
    let mut s: Vec<Rgb> = samples.to_vec();
    s.sort_by(|a, b| (a[0] + a[1] + a[2]).partial_cmp(&(b[0] + b[1] + b[2])).unwrap_or(std::cmp::Ordering::Equal));
    let mut c: Vec<Rgb> = (0..k).map(|i| s[(i * 2 + 1) * s.len() / (2 * k)]).collect();
    for _ in 0..8 {
        let mut sum = vec![[0f32; 3]; k]; let mut n = vec![0u32; k];
        for p in samples {
            let j = (0..k).min_by(|&a, &b| dist(p, &c[a]).partial_cmp(&dist(p, &c[b])).unwrap_or(std::cmp::Ordering::Equal)).unwrap();
            for ch in 0..3 { sum[j][ch] += p[ch]; } n[j] += 1;
        }
        for j in 0..k { if n[j] > 0 { c[j] = [sum[j][0] / n[j] as f32, sum[j][1] / n[j] as f32, sum[j][2] / n[j] as f32]; } }
    }
    c
}
fn nearest(p: &Rgb, c: &[Rgb]) -> f32 { c.iter().map(|x| dist(p, x)).fold(f32::MAX, f32::min) }

fn subsample(v: Vec<Rgb>, max: usize) -> Vec<Rgb> { if v.len() <= max { v } else { let step = v.len() / max + 1; v.into_iter().step_by(step).collect() } }

/// Majorité 3x3 : un pixel prend l'étiquette de la majorité de son voisinage (retire le bruit, lisse le bord).
fn majority(m: &[bool], w: usize, h: usize) -> Vec<bool> {
    let mut o = m.to_vec();
    for y in 0..h { for x in 0..w {
        let (mut n, mut t) = (0, 0);
        for dy in -1i32..=1 { for dx in -1i32..=1 {
            let (xx, yy) = (x as i32 + dx, y as i32 + dy);
            if xx < 0 || yy < 0 || xx >= w as i32 || yy >= h as i32 { continue; }
            t += 1; if m[yy as usize * w + xx as usize] { n += 1; }
        } }
        o[y * w + x] = n * 2 > t;
    } }
    o
}
/// Composantes connexes (4 voisins) de `target` ; rend l'étiquette de chaque pixel (0 = hors cible) et la taille de chaque composante.
fn components(m: &[bool], target: bool, w: usize, h: usize) -> (Vec<u32>, Vec<usize>) {
    let mut lab = vec![0u32; w * h]; let mut sizes = vec![0usize]; let mut stack = vec![];
    for s in 0..w * h {
        if m[s] != target || lab[s] != 0 { continue; }
        let id = sizes.len() as u32; sizes.push(0); lab[s] = id; stack.push(s);
        while let Some(p) = stack.pop() {
            sizes[id as usize] += 1; let (x, y) = (p % w, p / w);
            for (nx, ny) in [(x.wrapping_sub(1), y), (x + 1, y), (x, y.wrapping_sub(1)), (x, y + 1)] {
                if nx >= w || ny >= h { continue; }
                let q = ny * w + nx; if m[q] == target && lab[q] == 0 { lab[q] = id; stack.push(q); }
            }
        }
    }
    (lab, sizes)
}

/// `rgb` : w*h pixels (3 octets) ; `bx` : cadre où se trouve le sujet (x0, y0, x1, y1 en pixels). Rend le masque (true = sujet).
pub fn segment(rgb: &[u8], w: usize, h: usize, bx: (usize, usize, usize, usize)) -> Vec<bool> {
    let px: Vec<Rgb> = rgb.chunks_exact(3).map(|c| [c[0] as f32, c[1] as f32, c[2] as f32]).collect();
    let inside = |i: usize| { let (x, y) = (i % w, i / w); x >= bx.0 && x < bx.2 && y >= bx.1 && y < bx.3 };
    let sure_bg: Vec<Rgb> = subsample((0..w * h).filter(|&i| !inside(i)).map(|i| px[i]).collect(), 4000);
    if sure_bg.is_empty() { return vec![false; w * h]; }
    let mut bgc = kmeans(&sure_bg, 5);
    // seuil : au-delà de ce qu'on voit dans le fond sûr (95e centile de l'écart au fond appris), avec une marge
    let mut spread: Vec<f32> = sure_bg.iter().map(|p| nearest(p, &bgc)).collect(); spread.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let thr = (spread[spread.len() * 95 / 100] * 1.5).max(28.0);
    let mut fg: Vec<bool> = (0..w * h).map(|i| inside(i) && nearest(&px[i], &bgc) > thr).collect();
    for _ in 0..3 {
        let fs: Vec<Rgb> = subsample((0..w * h).filter(|&i| fg[i]).map(|i| px[i]).collect(), 4000);
        if fs.len() < 20 { break; }
        let fgc = kmeans(&fs, 5);
        // le fond apprend aussi de ce que le cadre contient de fond
        let more: Vec<Rgb> = subsample((0..w * h).filter(|&i| inside(i) && !fg[i]).map(|i| px[i]).collect(), 2000);
        let mut all = sure_bg.clone(); all.extend(more); bgc = kmeans(&all, 5);
        fg = (0..w * h).map(|i| inside(i) && nearest(&px[i], &fgc) < nearest(&px[i], &bgc) * 0.9).collect();
        fg = majority(&majority(&fg, w, h), w, h);
    }
    // la plus grande masse d'un seul tenant ; puis les trous (fond entouré de sujet) sont bouchés
    let (lab, sizes) = components(&fg, true, w, h);
    let Some((best, _)) = sizes.iter().enumerate().skip(1).max_by_key(|(_, s)| **s) else { return vec![false; w * h] };
    let mut m: Vec<bool> = lab.iter().map(|l| *l == best as u32).collect();
    let (hl, hs) = components(&m, false, w, h);
    let mut border = std::collections::HashSet::new();
    for x in 0..w { border.insert(hl[x]); border.insert(hl[(h - 1) * w + x]); }
    for y in 0..h { border.insert(hl[y * w]); border.insert(hl[y * w + w - 1]); }
    for i in 0..w * h { if !m[i] && hl[i] != 0 && !border.contains(&hl[i]) && hs[hl[i] as usize] < w * h { m[i] = true; } }
    m
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Fond en dégradé (pas uni), disque rouge, ou carré selon `shape`.
    fn scene(w: usize, h: usize, disc: bool) -> Vec<u8> {
        let mut v = Vec::with_capacity(w * h * 3);
        for y in 0..h { for x in 0..w {
            let on = if disc { ((x as f32 - w as f32 / 2.0).powi(2) + (y as f32 - h as f32 / 2.0).powi(2)).sqrt() < h as f32 / 4.0 } else { x > w / 3 && x < 2 * w / 3 && y > h / 3 && y < 2 * h / 3 };
            if on { v.extend([210, 30, 40]); } else { v.extend([(40 + x * 120 / w) as u8, (90 + y * 60 / h) as u8, 150]); }
        } }
        v
    }
    #[test]
    fn separe_un_disque_rouge_sur_un_fond_en_degrade() {
        let (w, h) = (96, 72); let m = segment(&scene(w, h, true), w, h, (6, 5, w - 6, h - 5));
        assert!(m[(h / 2) * w + w / 2], "le centre est sujet"); assert!(!m[0] && !m[w - 1] && !m[(h - 1) * w], "les coins sont fond");
        let truth = (std::f32::consts::PI * (h as f32 / 4.0).powi(2)) as usize; let got = m.iter().filter(|x| **x).count();
        assert!((got as f32 - truth as f32).abs() < truth as f32 * 0.15, "surface {got} contre {truth}");
    }
    #[test]
    fn un_sujet_de_la_couleur_du_fond_n_est_pas_trouve() {
        let (w, h) = (64, 48); let flat = vec![100u8; w * h * 3];
        let m = segment(&flat, w, h, (4, 4, w - 4, h - 4));
        assert_eq!(m.iter().filter(|x| **x).count(), 0);
    }
    #[test]
    fn les_trous_sont_bouches_et_le_bruit_retire() {
        let (w, h) = (64, 48); let mut s = scene(w, h, false);
        for x in 28..34 { for y in 20..26 { let i = (y * w + x) * 3; s[i] = 40; s[i + 1] = 100; s[i + 2] = 150; } } // un trou de la couleur du fond au milieu du carré
        let m = segment(&s, w, h, (3, 3, w - 3, h - 3));
        assert!(m[22 * w + 30], "le trou est rebouché");
    }
}
