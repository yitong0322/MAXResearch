// How the cards of a paper hold its argument together: the model reads what they all say at once and names the links
// between them, of the kinds a paper has: what the experiments back, what an ablation confirms, what is only assumed.
// The last step of an import, and asked for again from 连线. The lines the user names (custom) and those to the papers it
// cites (citation_ref) are never made here; what the figures prove is found with the figures (ingestPipeline.ts).
import { z } from 'zod';
import type { ModelGatewayAdapter } from '../../shared/adapters';
import { createEdge } from '../../shared/factories';
import { addLinks } from '../../shared/framework';
import { outlineOf, sectionsOf, type OutlineCard } from '../../shared/outline';
import type { CanvasEdge, WorkspaceSnapshot } from '../../shared/types';
import { generateJson } from './llm';
import { LINKS_SYSTEM_PROMPT } from './prompts';

const KINDS = ['supports_claim', 'ablation_proof', 'unverified_assumption'] as const;

const MAX_CHARS = 60_000;
const MAX_SAID = 600;
/** Links of a card to other cards; what the figures prove of it takes no room. */
const MAX_PER_CARD = 3;

const AnswerSchema = z.object({ links: z.array(z.unknown()) });
const LinkSchema = z.object({ from: z.number().int().nonnegative(), to: z.number().int().nonnegative(), kind: z.enum(KINDS) });

interface Named { card: OutlineCard; name: string }

/** Every card in the order of the argument, with the names of the stage and the sections it is in. */
function namedCards(snapshot: WorkspaceSnapshot): Named[] {
  const outline = outlineOf(snapshot);
  const parents = new Map(sectionsOf(outline).flatMap((s) => s.kids.map((k) => [k.id, s] as const)));
  const inSections = sectionsOf(outline).flatMap((section) => {
    const path = [section.title];
    for (let s = parents.get(section.id); s; s = parents.get(s.id)) path.unshift(s.title);
    return section.cards.map((card) => ({ card, name: [...path, ...(card.box.payload.title === section.title ? [] : [card.box.payload.title])].join(' > ') }));
  });
  return [...inSections, ...outline.loose.cards.map((card) => ({ card, name: card.box.payload.title }))];
}

/** What a card says; one that was not written speaks with its original. */
function saidBy({ box: { payload: { levels, paragraphs } } }: OutlineCard): string {
  const written = [levels.takeaway, ...levels.key].filter((x) => x.trim());
  return (written.length ? written : paragraphs.map((p) => p.text)).join(' | ').replace(/\s+/g, ' ').trim();
}

function userPrompt(title: string, cards: Named[], linked: Array<[number, number]>): string {
  const names = cards.reduce((n, c) => n + c.name.length + 10, 0);
  const room = Math.min(MAX_SAID, Math.max(40, Math.floor((MAX_CHARS - names) / cards.length)));
  const lines = cards.map(({ card, name }, i) => {
    const said = saidBy(card);
    return `[${i}] ${name}${said && ': '}${said.length > room ? `${said.slice(0, room)}…` : said}`;
  });
  const known = linked.length ? `\n\nLinked already: ${linked.map((pair) => pair.join('-')).join(', ')}` : '';
  return `Paper: ${title}\nCards: ${cards.length} (indices 0–${cards.length - 1})\n\n${lines.join('\n')}${known}`;
}

/**
 * New links between cards: of one paper (the cards made of its words), or all of them. The links the document has stay
 * as they are. Stores nothing.
 */
export async function findLinks(gateway: ModelGatewayAdapter, snapshot: WorkspaceSnapshot, { sourceId, signal }: { sourceId?: string; signal?: AbortSignal } = {}): Promise<CanvasEdge[]> {
  const isOfPaper = ({ box: { payload } }: OutlineCard) => payload.sourceId === sourceId && payload.paragraphs.length > 0;
  const cards = namedCards(snapshot).filter(({ card }) => !sourceId || isOfPaper(card));
  if (cards.length < 2) return [];
  const at = new Map(cards.map(({ card }, i) => [card.box.id, i]));
  const linked = snapshot.edges.flatMap((e): Array<[number, number]> => {
    const [from, to] = [at.get(e.sourceBoxId), at.get(e.targetBoxId)];
    return from === undefined || to === undefined ? [] : [[from, to]];
  });
  const title = snapshot.workspace.paper?.title || snapshot.workspace.title;
  const { links } = await generateJson(gateway, { tier: 'strong', system: LINKS_SYSTEM_PROMPT, user: userPrompt(title, cards, linked), schema: AnswerSchema, signal });

  const isCard = (id: string) => snapshot.boxes.some((b) => b.type === 'fold' && b.id === id);
  const count = new Map<string, number>();
  const linksOf = (id: string) => count.get(id) ?? 0;
  const add = (e: CanvasEdge) => [e.sourceBoxId, e.targetBoxId].forEach((id) => count.set(id, linksOf(id) + 1));
  snapshot.edges.filter((e) => isCard(e.sourceBoxId) && isCard(e.targetBoxId)).forEach(add);
  let now = snapshot;
  for (const link of links) {
    const { data } = LinkSchema.safeParse(link);
    const [from, to] = data ? [cards[data.from], cards[data.to]].map((c) => c?.card.box.id) : [];
    if (!data || !from || !to || linksOf(from) >= MAX_PER_CARD || linksOf(to) >= MAX_PER_CARD) continue;
    const edge = createEdge({ workspaceId: snapshot.workspace.id, sourceBoxId: from, targetBoxId: to, relationType: data.kind });
    const then = addLinks(now, [edge]);
    if (then !== now) add(edge);
    now = then;
  }
  return now.edges.slice(snapshot.edges.length);
}
