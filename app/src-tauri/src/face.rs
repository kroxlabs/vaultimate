//! Détecteur de visage maison, sans modèle ni licence tierce : on cherche la plus grande tache de couleur de peau qui a la forme d'un visage (ovale plutôt haut, plein).
//! Limites assumées : il se trompe sur les murs ou meubles couleur chair et sur les visages très sombres ou très éclairés ; les mains et les bras sont écartés par leur forme.
//! Quand il ne trouve rien de convaincant, l'appelant garde le centre d'intérêt par mouvement (voir `reframe.rs`).

/// Un visage trouvé : centre et taille en parts de l'image (0 à 1), et une note de confiance (0 à 1).
#[derive(Debug, PartialEq, Clone, Copy)]
pub struct Face { pub x: f64, pub y: f64, pub size: f64, pub score: f64 }

const MIN_AREA_SHARE: f64 = 0.004;
const MAX_AREA_SHARE: f64 = 0.35;
const MIN_FILL: f64 = 0.55;
const MIN_ASPECT: f64 = 0.8;
const MAX_ASPECT: f64 = 2.0;
const MIN_SCORE: f64 = 0.25;
const ERODE_KEEP: usize = 6;

fn is_skin(r: u8, g: u8, b: u8) -> bool {
    let (r, g, b) = (r as f64, g as f64, b as f64);
    let y = 0.299 * r + 0.587 * g + 0.114 * b;
    let cb = 128.0 - 0.168_736 * r - 0.331_264 * g + 0.5 * b;
    let cr = 128.0 + 0.5 * r - 0.418_688 * g - 0.081_312 * b;
    y > 45.0 && (77.0..=127.0).contains(&cb) && (133.0..=173.0).contains(&cr) && r > g && r > b
}

/// Retire les points isolés : un point de peau n'est gardé que si au moins `ERODE_KEEP` de ses 9 cases (lui compris) en sont.
fn clean(mask: &[bool], w: usize, h: usize) -> Vec<bool> {
    let mut out = vec![false; w * h];
    for y in 1..h - 1 { for x in 1..w - 1 {
        if !mask[y * w + x] { continue; }
        let n = (y - 1..=y + 1).flat_map(|yy| (x - 1..=x + 1).map(move |xx| (xx, yy))).filter(|&(xx, yy)| mask[yy * w + xx]).count();
        out[y * w + x] = n >= ERODE_KEEP;
    } }
    out
}

struct Blob { area: usize, min_x: usize, max_x: usize, min_y: usize, max_y: usize, sum_x: usize, sum_y: usize }

fn blobs(mask: &[bool], w: usize, h: usize) -> Vec<Blob> {
    let mut seen = vec![false; w * h];
    let mut found = Vec::new();
    for start in 0..w * h {
        if !mask[start] || seen[start] { continue; }
        let mut blob = Blob { area: 0, min_x: w, max_x: 0, min_y: h, max_y: 0, sum_x: 0, sum_y: 0 };
        let mut stack = vec![start];
        seen[start] = true;
        while let Some(i) = stack.pop() {
            let (x, y) = (i % w, i / w);
            blob.area += 1; blob.sum_x += x; blob.sum_y += y;
            blob.min_x = blob.min_x.min(x); blob.max_x = blob.max_x.max(x); blob.min_y = blob.min_y.min(y); blob.max_y = blob.max_y.max(y);
            for (nx, ny) in [(x.wrapping_sub(1), y), (x + 1, y), (x, y.wrapping_sub(1)), (x, y + 1)] {
                if nx < w && ny < h && mask[ny * w + nx] && !seen[ny * w + nx] { seen[ny * w + nx] = true; stack.push(ny * w + nx); }
            }
        }
        found.push(blob);
    }
    found
}

/// Le visage le plus probable d'une image RGB (3 octets par point, `w` × `h`), ou rien.
pub fn detect(rgb: &[u8], w: usize, h: usize) -> Option<Face> {
    if w < 8 || h < 8 || rgb.len() < w * h * 3 { return None; }
    let mask: Vec<bool> = rgb.chunks_exact(3).take(w * h).map(|p| is_skin(p[0], p[1], p[2])).collect();
    let total = (w * h) as f64;
    blobs(&clean(&mask, w, h), w, h).into_iter().filter_map(|b| {
        let share = b.area as f64 / total;
        let (bw, bh) = ((b.max_x - b.min_x + 1) as f64, (b.max_y - b.min_y + 1) as f64);
        let (fill, aspect) = (b.area as f64 / (bw * bh), bh / bw);
        if !(MIN_AREA_SHARE..=MAX_AREA_SHARE).contains(&share) || fill < MIN_FILL || !(MIN_ASPECT..=MAX_ASPECT).contains(&aspect) { return None; }
        let (cx, cy) = (b.sum_x as f64 / b.area as f64 / w as f64, b.sum_y as f64 / b.area as f64 / h as f64);
        // plein et ovale (une ellipse remplit environ 78 % de sa boîte), plutôt dans le haut de l'image, et assez grand
        let oval = 1.0 - ((fill - 0.78).abs() / 0.3).min(1.0);
        let shape = oval * (1.0 - ((aspect - 1.25).abs() / 1.0).min(1.0));
        let height_bonus = 1.0 - ((cy - 0.4).abs() / 0.6).min(1.0) * 0.5;
        let score = (shape * height_bonus * (share / 0.05).min(1.0).max(0.3)).min(1.0);
        (score >= MIN_SCORE).then_some(Face { x: cx, y: cy, size: (bw / w as f64).max(bh / h as f64), score })
    }).max_by(|a, b| a.score.total_cmp(&b.score))
}

#[cfg(test)]
mod tests {
    use super::*;
    const W: usize = 128;
    const H: usize = 72;
    const SKIN: [u8; 3] = [224, 172, 130];
    const WALL: [u8; 3] = [70, 90, 140];

    fn scene(shapes: impl Fn(usize, usize) -> bool) -> Vec<u8> {
        (0..W * H).flat_map(|i| if shapes(i % W, i / W) { SKIN } else { WALL }).collect()
    }
    fn ellipse(cx: f64, cy: f64, rx: f64, ry: f64) -> impl Fn(usize, usize) -> bool {
        move |x, y| ((x as f64 - cx) / rx).powi(2) + ((y as f64 - cy) / ry).powi(2) <= 1.0
    }

    #[test]
    fn trouve_un_visage_ovale_la_ou_il_est() {
        let face = detect(&scene(ellipse(90.0, 28.0, 11.0, 15.0)), W, H).expect("un visage");
        assert!((face.x - 90.0 / W as f64).abs() < 0.03 && (face.y - 28.0 / H as f64).abs() < 0.05, "{face:?}");
        assert!(face.score > 0.4 && face.size > 0.3, "{face:?}");
    }

    #[test]
    fn rien_sur_un_fond_sans_peau() {
        assert_eq!(detect(&scene(|_, _| false), W, H), None);
    }

    #[test]
    fn un_bras_allonge_n_est_pas_un_visage_mais_le_visage_oui() {
        let arm_and_face = |x: usize, y: usize| (60..120).contains(&x) && (50..56).contains(&y) || ellipse(30.0, 25.0, 10.0, 14.0)(x, y);
        let face = detect(&scene(arm_and_face), W, H).expect("le visage");
        assert!(face.x < 0.4, "{face:?}");
        assert_eq!(detect(&scene(|x, y| (20..110).contains(&x) && (50..56).contains(&y)), W, H), None, "un bras seul n'est pas retenu");
    }

    #[test]
    fn les_points_isoles_sont_ignores_et_une_image_trop_courte_aussi() {
        assert_eq!(detect(&scene(|x, y| x == 40 && y == 20), W, H), None);
        assert_eq!(detect(&[0, 0, 0], W, H), None);
    }
}
