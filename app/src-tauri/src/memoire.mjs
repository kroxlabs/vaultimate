// Vaultimate : lancé par Claude Code à chaque message de l'utilisateur. Ce qu'il écrit est ajouté au contexte de Claude.
// Le message ne sort pas de ce PC : il va à l'application Vaultimate, qui rend les souvenirs utiles. Application fermée : la règle seule.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const RULE = `Vaultimate rule (set by the user).
- Small task: do it, check it, say so in a few lines. Big task (several steps or files, or hard to undo): show a short plan in the chat, wait for their ok, then go to the end on your own, testing as you go. If other AIs would help, use team_plan for that plan and team_start once they said yes.
- Always stop before merging, publishing, deleting or paying.
- Look in the vault (search_notes) before asking the user something. Change vault notes only with propose_edit. For video, use the Vaultimate Studio tools.
- Keep what will matter later with memory_save, without being asked: preferences, decisions, project state, lessons.`;
let known = '';
try {
  let text = '';
  for await (const part of process.stdin) text += part;
  const event = JSON.parse(text);
  const link = JSON.parse(readFileSync(join(homedir(), '.vaultimate', 'cli.json'), 'utf8'));
  const r = await fetch(`http://127.0.0.1:${link.port}/cli/relay?agent=cli`, {
    method: 'POST', signal: AbortSignal.timeout(2000), headers: { 'content-type': 'application/json', authorization: `Bearer ${link.token}` },
    body: JSON.stringify({ tool: 'cli_prompt', args: { prompt: String(event.prompt ?? '').slice(0, 8000), cwd: String(event.cwd ?? '') } }),
  });
  if (r.ok) known = JSON.parse(await r.text()).text ?? '';
} catch { /* application fermée ou occupée : on ne retarde jamais l'utilisateur */ }
process.stdout.write(known ? `${RULE}\n\n${known}\n` : `${RULE}\n`);
