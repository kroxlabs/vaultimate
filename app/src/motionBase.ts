/** Recette de départ d'un motion design (demande du 13/12) : donnée à l'IA quand elle ouvre le Studio, montrée à l'humain dans « Contenu ».
 *  C'est un réglage de base : les consignes permanentes et la direction artistique de l'humain passent devant. Pur. */
export const MOTION_BASE = `MOTION DESIGN, BASE RECIPE (default whenever the human asks for a motion design; their standing instructions, art direction and requests win over it):
1. Brand: apply the product's art direction (da_list): colours, fonts, logo, tempo. None yet: define it with da_save first. Dark base, one light plane for contrast, the accent kept for the problem.
2. Structure (about 28 s, vertical): a question naming the problem (0-4 s), the idea on the light plane in big type (4-8 s), who does what with real interface (8-12 s), the product in action with typing, cursor and click (12-20 s), the result (20-25 s), the animated logo, then still (last 3 s).
3. Tempo: a voice-over in female voice, one short sentence per shot; shots of 2 to 4.2 s; each word lands when spoken; a slow camera move so nothing is ever still; music at the art direction's BPM (about 110 if none), lowered under the voice; a soft sound on each click and transition.
4. Morphing (required): each shot grows out of the previous one, a shared shape carrying over (button to disc to opening, field to window to card, lines to logo). Transitions of about 0.45 s: blurred cross-fade, zoom through a window, circular opening. No slides, wipes or hard cuts.
5. Look: the Studio elements first (video_list), your own ones for what comes back (element_save); kinetic typography (words from blurred to sharp, the spoken word lit), real interface elements (windows tilted in perspective, fields, lists, cursor, buttons that react), depth. No pictogram people, no illustrated boxes, no walls of text, no third-party brand, fictional data only.
6. When the Studio blocks cannot do a move (morph, word-by-word blur, tilted window), draw the picture track frame by frame in a page, encode it with ffmpeg and bring it in as one media; voice, music and sounds stay in the Studio. Check a frame sheet before showing it.`;

/** La même recette en mots simples, pour l'écran. */
export const MOTION_BASE_FR: [string, string][] = [
  ['Marque', 'tes couleurs, tes polices, ton logo et ton tempo'],
  ['Déroulé', 'la question, l’idée, qui fait quoi, le produit en action, le résultat, puis le logo'],
  ['Rythme', 'voix féminine, une phrase courte par plan, jamais d’image figée'],
  ['Morphose', 'chaque plan naît du précédent : une forme se transforme et fait le passage'],
  ['Rendu', 'grands mots qui deviennent nets, vraies fenêtres en relief, curseur et clics'],
];
