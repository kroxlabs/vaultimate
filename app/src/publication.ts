/** Lot E : publication sur TikTok. L'IA PRÉPARE (fichier, légende, réglages proposés) ; l'HUMAIN voit le formulaire de TikTok et clique Publier.
 *  Ce fichier est la partie pure : le brouillon de publication, ses vérifications, les textes de consentement, l'état après publication. */

export type Privacy = 'PUBLIC_TO_EVERYONE' | 'MUTUAL_FOLLOW_FRIENDS' | 'FOLLOWER_OF_CREATOR' | 'SELF_ONLY';
export const PRIVACY: Privacy[] = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'];
export const PRIVACY_LABEL: Record<Privacy, string> = { PUBLIC_TO_EVERYONE: 'Tout le monde', MUTUAL_FOLLOW_FRIENDS: 'Amis (abonnement mutuel)', FOLLOWER_OF_CREATOR: 'Abonnés', SELF_ONLY: 'Moi seul·e (privé)' };
import { formatIssues, isNetwork, NETWORKS, PROFILES, textIssues, type Network } from './networks';
export type PubState = 'prepared' | 'sending' | 'published' | 'failed';
export interface Draft {
  /** réseau visé (TikTok par défaut : les anciens brouillons) et titre (YouTube) */ network: Network; title: string;
  file: string; caption: string; privacy: Privacy | ''; aigc: boolean; brandOrganic: boolean; brandContent: boolean; coverMs: number;
  disableComment: boolean; disableDuet: boolean; disableStitch: boolean; note: string; by: string; t: number;
  duration: number; width: number; height: number; size: number;
  state: PubState; publishId: string; postId: string; error: string; publishedAt: number;
}
export const MAX_CAPTION = 2200, EXT = /\.(mp4|mov|webm)$/i;
const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n) : '');
const numOr = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);

export function parseDraft(v: unknown): Draft | null {
  const r = v as Record<string, unknown> | null; if (!r || typeof r !== 'object' || typeof r.file !== 'string' || !r.file) return null;
  const st = (['prepared', 'sending', 'published', 'failed'] as string[]).includes(String(r.state)) ? (r.state as PubState) : 'prepared';
  return {
    network: isNetwork(r.network) ? r.network : 'tiktok', title: clip(r.title, 100),
    file: clip(r.file, 300), caption: clip(r.caption, MAX_CAPTION), privacy: (PRIVACY as string[]).includes(String(r.privacy)) ? (r.privacy as Privacy) : '', aigc: r.aigc === true, brandOrganic: r.brandOrganic === true, brandContent: r.brandContent === true, coverMs: numOr(r.coverMs),
    disableComment: r.disableComment === true, disableDuet: r.disableDuet === true, disableStitch: r.disableStitch === true, note: clip(r.note, 500), by: clip(r.by, 40), t: numOr(r.t),
    duration: numOr(r.duration), width: numOr(r.width), height: numOr(r.height), size: numOr(r.size), state: st, publishId: clip(r.publishId, 100), postId: clip(r.postId, 60), error: clip(r.error, 400), publishedAt: numOr(r.publishedAt),
  };
}
export interface ProbeLike { duration: number; width: number; height: number; size: number; video: boolean }

/** Prépare (ou remplace) le brouillon d'une pièce. Ne publie rien, ne change pas le statut. */
export function prepareDraft(args: Record<string, unknown>, probe: ProbeLike, by: string, now: number, prev: Draft | null): Draft | string {
  const file = clip(args.file, 300);
  if (!file || !EXT.test(file)) return 'file must be the path of an exported video of the Studio folder (.mp4, .mov or .webm), e.g. exports/<film>/<name>.mp4';
  if (prev && prev.state === 'sending') return 'a publication of this piece is being sent right now: wait for it to finish';
  if (prev && prev.state === 'published') return 'this piece has already been published: create a new piece for a new video';
  if (!probe.video) return 'this file has no video stream';
  if (args.network !== undefined && !isNetwork(args.network)) return `network must be one of: ${NETWORKS.join(', ')}`;
  const network: Network = isNetwork(args.network) ? args.network : prev?.network ?? 'tiktok', prof = PROFILES[network];
  const caption = args.caption === undefined ? prev?.caption ?? '' : clip(args.caption, prof.textMax + 1);
  if (!caption) return network === 'shorts' || network === 'youtube' ? 'caption is required: it is the video description (hashtags included)' : 'caption is required (the text under the video, hashtags included)';
  if (caption.length > prof.textMax) return `caption is too long: ${prof.textMax} characters at most on ${prof.label}`;
  const title = args.title === undefined ? prev?.title ?? '' : clip(args.title, 101);
  if (prof.titleMax && !title) return `title is required on ${prof.label} (${prof.titleMax} characters at most)`;
  if (prof.titleMax && title.length > prof.titleMax) return `title is too long: ${prof.titleMax} characters at most`;
  let privacy: Privacy | '' = prev?.privacy ?? '';
  if (args.privacy !== undefined && args.privacy !== '') { if (!(PRIVACY as string[]).includes(String(args.privacy))) return `privacy must be one of ${PRIVACY.join(', ')}`; privacy = args.privacy as Privacy; }
  const b = (k: string, d: boolean): boolean => (args[k] === undefined ? d : args[k] === true);
  return {
    network, title: prof.titleMax ? title : '', file, caption, privacy, aigc: b('aigc', prev?.aigc ?? false), brandOrganic: b('brand_organic', prev?.brandOrganic ?? false), brandContent: b('brand_content', prev?.brandContent ?? false),
    coverMs: args.cover_ms === undefined ? prev?.coverMs ?? 0 : numOr(args.cover_ms), disableComment: b('disable_comment', prev?.disableComment ?? false), disableDuet: b('disable_duet', prev?.disableDuet ?? false), disableStitch: b('disable_stitch', prev?.disableStitch ?? false),
    note: args.note === undefined ? prev?.note ?? '' : clip(args.note, 500), by: clip(by, 40) || 'IA', t: now, duration: probe.duration, width: probe.width, height: probe.height, size: probe.size,
    state: 'prepared', publishId: '', postId: '', error: '', publishedAt: 0,
  };
}
/** Avertissements (jamais bloquants) lus sur le brouillon : l'humain décide. */
export function warnings(d: Draft): string[] {
  const w: string[] = [...formatIssues(d.network, d), ...textIssues(d.network, d.caption, d.title)];
  if (d.network !== 'tiktok') return w;
  if (d.size > 4 * 1024 ** 3) w.push('the file is over 4 GB: TikTok will refuse it');
  if (!d.aigc) w.push('aigc is false: set it to true if the video is AI-generated or heavily AI-edited (TikTok requires the label)');
  if (d.brandContent && d.privacy === 'SELF_ONLY') w.push('branded content cannot be private');
  return w;
}
export function draftText(id: string, d: Draft): string {
  const w = warnings(d);
  const P = PROFILES[d.network], tt = d.network === 'tiktok';
  return [`Publication of ${id} on ${P.label}: ${d.state}. File ${d.file} (${d.width}x${d.height}, ${d.duration}s, ${(d.size / 1048576).toFixed(1)} MB). Prepared by ${d.by || 'someone'}.`,
    ...(d.title ? [`Title (${d.title.length}/${P.titleMax}): ${d.title}`] : []),
    `${P.titleMax ? 'Description' : 'Caption'} (${d.caption.length}/${P.textMax}): ${d.caption}`,
    ...(tt ? [`Proposed privacy: ${d.privacy || 'not chosen (the human chooses among the options TikTok gives for their account)'}; AI-generated label: ${d.aigc ? 'yes' : 'no'}; comments ${d.disableComment ? 'off' : 'on'}, duet ${d.disableDuet ? 'off' : 'on'}, stitch ${d.disableStitch ? 'off' : 'on'}.`] : []),
    ...(d.error ? [`Last error: ${d.error}`] : []), ...(d.postId ? [`${P.label} post id: ${d.postId}`] : []),
    ...(w.length ? ['Warnings: ' + w.join('; ') + '.'] : []),
    d.state === 'published' ? 'Published by the human.' : tt ? 'Nothing is sent to TikTok until the human opens "Publier sur TikTok" on the piece, checks everything and clicks Publier.' : `Nothing is sent: this is a ready-to-upload package. The human opens it on the piece, copies the text, uploads the video by hand (${P.where}) and marks it as published.`].join('\n');
}

/** Textes obligatoires du formulaire (exigences de TikTok pour la publication directe). */
export const CONSENT = 'En publiant, tu acceptes la Music Usage Confirmation de TikTok.';
export const CONSENT_BRAND = 'En publiant, tu acceptes la Branded Content Policy et la Music Usage Confirmation de TikTok.';
export const UNAUDITED_NOTE = 'Tant que l\'application TikTok n\'est pas validée par TikTok, seules des publications privées (Moi seul·e) sont permises.';

/** Ce que l'humain peut régler dans le formulaire, compte tenu de ce que TikTok autorise pour son compte. */
export interface Creator { privacy_level_options?: string[]; comment_disabled?: boolean; duet_disabled?: boolean; stitch_disabled?: boolean; max_video_post_duration_sec?: number; creator_nickname?: string; creator_username?: string }
export function formProblems(d: Draft, c: Creator, privacy: string, caption: string, consent: boolean): string[] {
  const p: string[] = [];
  if (!privacy) p.push('choisis qui peut voir la vidéo');
  else if (!(c.privacy_level_options ?? []).includes(privacy)) p.push('ce choix de confidentialité n\'est pas permis pour ce compte');
  if (!caption.trim()) p.push('la légende est vide'); if (caption.length > MAX_CAPTION) p.push('la légende est trop longue');
  if (c.max_video_post_duration_sec && d.duration > c.max_video_post_duration_sec) p.push(`la vidéo dépasse les ${c.max_video_post_duration_sec} s permises pour ce compte`);
  if (d.brandContent && privacy === 'SELF_ONLY') p.push('un contenu de marque ne peut pas être privé');
  if (!consent) p.push('accepte la déclaration de TikTok');
  return p;
}
