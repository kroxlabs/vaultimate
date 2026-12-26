/** Lot D : variantes d'un film. Une variante est une COPIE du film (mêmes identifiants de blocs, donc comparable bloc par bloc) rattachée au film
 *  d'origine : autre accroche, autre rythme, autre format. L'IA la modifie avec `video_edit` ; l'humain choisit. Pur. */
import { compareFilms, comparisonText } from './videoVersions';
import { measureVideo } from './videoMeasure';
import { total, uid, VFORMATS, type Video } from './video';

export const MAX_VARIANTS = 6;
/** Le film racine d'une famille de variantes. */
export const rootOf = (all: Video[], v: Video): Video => (v.variantOf ? all.find((x) => x.id === v.variantOf) ?? v : v);
export const familyOf = (all: Video[], v: Video): Video[] => { const r = rootOf(all, v); return [r, ...all.filter((x) => x.variantOf === r.id)]; };

export function makeVariant(all: Video[], origin: Video, label: unknown, format: unknown): Video | string {
  const lab = typeof label === 'string' ? label.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 40) : '';
  if (!lab) return 'label is required: a short name for this variant (e.g. "B", "hook question", "horizontal")';
  const root = rootOf(all, origin), fam = familyOf(all, root);
  if (fam.length - 1 >= MAX_VARIANTS) return `at most ${MAX_VARIANTS} variants per film: remove or keep working on an existing one`;
  if (fam.some((x) => (x.label ?? '').toLowerCase() === lab.toLowerCase())) return `a variant called "${lab}" already exists for this film`;
  let w = origin.w, h = origin.h;
  if (format !== undefined && format !== '') { const f = VFORMATS.find((x) => x.id === format); if (!f) return `unknown format. Use: ${VFORMATS.map((x) => x.id).join(', ')}`; w = f.w; h = f.h; }
  const base = `${root.name} · ${lab}`.slice(0, 80); let name = base;
  for (let n = 2; all.some((x) => x.name === name); n++) name = `${base.slice(0, 76)} ${n}`;
  const copy = JSON.parse(JSON.stringify(origin)) as Video;
  return { ...copy, id: uid('v'), name, w, h, variantOf: root.id, label: lab };
}

/** Tableau : une ligne par film de la famille, avec ses mesures ; puis les différences de chaque variante avec l'origine. */
export function familyText(all: Video[], v: Video): string {
  const fam = familyOf(all, v), root = fam[0];
  const rows = fam.map((f) => {
    const m = measureVideo(f), first = m.shots.list.length > 1 ? m.shots.list[1].start : null;
    return `${f.id === root.id ? 'origin' : 'variant'} ${f.id} "${f.label || 'origin'}" ${f.w}x${f.h}: ${total(f)}s, ${m.shots.count} shot(s), ${m.shots.cutsPer10s} cut(s)/10 s, first cut ${first === null ? 'none' : `${first}s`}, ${m.texts.length} text(s)${m.texts.length ? `, fastest reading ${Math.max(...m.texts.map((t) => t.cps))} chars/s` : ''}${f.blocks.find((b) => b.track === 'texte') ? `, first text "${f.blocks.find((b) => b.track === 'texte')!.text.slice(0, 60)}"` : ''}`;
  });
  const diffs = fam.slice(1).map((f) => comparisonText(compareFilms(root, f, 'origin', `"${f.label}"`)));
  return [`Variants of "${root.name}" (${fam.length - 1} variant(s)). Numbers only; the human chooses.`, ...rows, ...(diffs.length ? ['', 'Differences with the origin:', ...diffs] : ['No variant yet: create one with video_variant action "create".'])].join('\n');
}
