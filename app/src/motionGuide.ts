/** Les guides de motion design livrés avec le Studio : l'IA en lit un quand elle en a besoin (`motion_guide`), au lieu de tout recevoir à chaque fois. Pur.
 *  Textes écrits pour les outils du Studio, d'après trois méthodes ouvertes : Cinetic (Leonxlnx, MIT), motionmaxxing (Tejas Makwana, Apache 2.0 ; durées mesurées
 *  sur 53 extraits de films professionnels) et reanimate (Niaz Morshed, MIT). Aucun de leurs programmes n'est livré. Licences : THIRD-PARTY-NOTICES.md.
 *  Les consignes permanentes et la direction artistique de la personne passent toujours devant. */
export interface Guide { id: string; label: string; when: string; text: string }

export const GUIDES: Guide[] = [
  { id: 'idea', label: 'Trouver l’idée', when: 'before the first shot of any film', text: `1. Write four lines: who watches, their problem, the one thing they must remember, what they should feel.
2. Find three openings of different kinds (one task done for real, a joke, a phrase that transforms, a still moment that breaks). Keep the one no competitor could reuse: hide the logo, does the film still belong to this product?
3. Show, then say. A claim is followed at once by the product doing it, with real content. Never invent a number, a user or a quote.
4. Each shot buys one belief: write "the viewer now thinks …" for each. A shot without that sentence is removed.
5. At most one shot in four is a strong one. The rest prepares it. Leave a breath of 0.6 to 1.5 s before the payoff.
6. The film must be understood with the sound off, and something specific must still happen with the words hidden.
Usual lengths: one feature 15-22 s, launch 20-32 s, social hook readable in the first 2 s. Then write the board with storyboard_set.` },
  { id: 'timing', label: 'Durées et vitesses', when: 'when setting durations, entries and exits', text: `Measured on professional films (medians, at 30 images per second):
- a move or a scale: 0.33 to 0.40 s to arrive, 0.33 to 0.47 s to leave; opacity 0.20 s; blur 0.23 s. Fast 0.20 s, slow 0.80 s. Longer than 1 s is rare: keep it for the camera.
- arriving slows down (most of the way in the first third, then a long tail); leaving speeds up and goes out at full speed. No bounce, or one in the whole film.
- things arrive by moving, by a cut or by becoming sharp. A plain fade is for one object, not between two scenes.
- several objects: 0.06 to 0.15 s between each.
- never a frozen image: a hold keeps one living thing (slow push of 2 to 4 %, light, cursor).
- last shot: arrivals twice as fast, then 0.6 to 1.4 s of rest, and the end.
Check with video_measures, then video_sheet on the busy second.` },
  { id: 'transitions', label: 'Passages entre plans', when: 'when joining two shots', text: `Plan the last 0.2 s of a shot and the first 0.2 s of the next one together.
1. Default: a hard cut in the middle of a movement. The first shot speeds up into the cut, the next is already moving in the same direction.
2. Best: one object carried across (same place within 2 %, same size, same colour): a button becomes a disc, a line becomes the logo. Note it for each cut in the board.
3. The effect becomes the next background: a growing disc or a band fills the frame and is the new scene.
4. A container is replaced: the card shrinks 9 %, the new one takes its place at full size.
5. Changing world completely (a joke, then the product): black and silence for 0.3 to 0.6 s, then the new world at full force. Do not soften it.
Avoid: cross-fade between scenes, white flash without a reason, the same wipe every time.
Cut on the beat: audio_tempo gives the beats, the strong hits and where the music rises; put the reveal on the start of the loudest part.` },
  { id: 'type', label: 'Texte animé', when: 'when words carry the film', text: `- One idea per screen, one line if possible. Rewrite before wrapping. Sentence case, one typeface; emphasis by size or colour of one word, not bold everywhere.
- Words arrive whole, at speech speed: 0.10 to 0.20 s between words for a headline, 0.27 to 0.40 s with a voice. Letter by letter only inside the product's own input field.
- A word may act its meaning (split, stretch, fall, stay alone while the others leave), once or twice per film.
- Text appears 0 to 0.07 s BEFORE it is heard, never after. Get the words with video_transcribe, give them to the element's words.
- Reading time: at least 0.3 s per word plus 0.5 s. Vertical film: keep text between 10 % and 65 % of the height, away from the right edge.
- Write like a person speaks, then cut half. Refuse: "Not just X, it's Y", "Meet X", "Unlock", "seamless", three one-word sentences in a row.` },
  { id: 'ui', label: 'Montrer le produit', when: 'when an app or a site is on screen', text: `- Real captures or a faithful rebuild, with safe example content. Say on screen or in the description when it is a demo.
- Never the whole window small: zoom on the useful part, text at 4 % of the height or more, element 55 % of the width or more.
- One action followed to its result: cursor arrives and stops, click (the button sinks 0.1 s), the answer 0.03 s later, then the result fills the frame.
- Typing has an irregular rhythm; counters end on their value and stay.
- The camera moves toward what changes, one move at a time.
- Only one lit thing per image. Hide accounts, addresses and private names.` },
  { id: 'sound', label: 'Son et rythme', when: 'when adding voice, music and effects', text: `1. Order: script, voice, word times (video_transcribe), picture on those times, effects, then music.
2. Script: 2.5 to 3 words per second, slower for the last line (1.2 to 1.7). One short line per shot. A sentence may run across a cut.
3. Choose one clock: the voice, or the music. Under 15 s without a story, music alone is often better.
4. audio_tempo gives beats, strong hits and parts. Cuts on beats, the reveal on a strong hit or at the start of the loudest part.
5. Effects: 3 to 6 moments that deserve one, starting exactly on the contact. 0.2 to 0.5 s of near silence before the big hit makes it bigger.
6. Lower the music under the voice (ducking). Check with video_listen: about -14 LUFS, no peak above -1 dB, no silent end.` },
  { id: 'ending', label: 'Fin du film', when: 'for the last shot', text: `- The logo arrives because something led to it (the shape of the last action, the object carried since the start), not on an empty slide.
- Quieter and smaller than the strongest shot. One name, one action or one date. No list, no paragraph.
- The name is complete 0.1 to 0.2 s before it is said.
- Everything is still for 0.6 to 1.4 s, then the film ends. For a loop, the last image leads back to the first.
- The last shot is at most a quarter of the film.` },
  { id: 'avoid', label: 'À ne pas livrer', when: 'before showing or exporting', text: `Look at video_sheet as a stranger would, describe each image in one sentence, then remove:
- small labels in corners, counters "02 / 05", time codes, progress bars that mean nothing;
- slide layouts: title at the left and device at the right, title then three points;
- generic cards with a coloured dot, fake names or figures where the real product has better;
- a small object alone on an empty background for more than a second;
- the same object at the same place for three shots;
- the first image the name makes you think of (a rocket for "launch", stars for a star-like name);
- invented proof, slogans in threes, an end card longer than 1.4 s.
Then watch once at normal speed, once without sound, once at phone size. Say what you checked and what you did not.` },
  { id: 'remake', label: 'Refaire un mouvement', when: 'when the human says "make it move like this" with a video', text: `1. The reference is a file of the Studio (reference_add, reference_analyse). Take the idea, the timing and the relations between movements, never its images, its sound or its logo.
2. Say which one you aim for: same rhythm and easing with our own content (default), or as close as possible.
3. Look at every image of the useful seconds (video_sheet). Write one line per object: what starts it, start, duration, from, to, speed at arrival, gap with the next one. A "?" means you have not looked enough.
4. Build it, export a draft.
5. motion_compare {reference, copy}: it gives how late the copy is, whether both move at the same moments, how much each moves, the worst instants, and both strips one above the other.
6. Fix the smallest thing the numbers point at, and compare again. Good for the same rhythm: late within 0.08 s and rhythm 0.8 or more. The image gap only matters for an exact copy: other colours and texts raise it.
7. After five rounds, stop and say what still differs, with its number.` },
];

export const guideList = (): string => `MOTION GUIDES (read one with studio_more {name:"motion_guide", args:{topic}} when its moment comes, not all at once; the human's standing instructions win over them):\n${GUIDES.map((g) => `- ${g.id}: ${g.when}`).join('\n')}`;
export function guideTool(args: Record<string, unknown>): { text: string; isError: boolean } {
  const topic = typeof args.topic === 'string' ? args.topic.trim().toLowerCase() : ''; if (!topic) return { text: guideList(), isError: false };
  const g = GUIDES.find((x) => x.id === topic); return g ? { text: `MOTION GUIDE: ${g.id} (${g.when})\n${g.text}`, isError: false } : { text: `unknown guide "${topic.slice(0, 40)}". Known: ${GUIDES.map((x) => x.id).join(', ')}`, isError: true };
}
