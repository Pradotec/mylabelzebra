import { describe, it, expect, beforeEach, vi } from 'vitest';

const sent = vi.hoisted(() => ({ n: 0 }));
vi.mock('./actions', async (orig) => ({
  ...(await orig<typeof import('./actions')>()),
  sendJobsToZebra: vi.fn(async (_d: unknown, jobs: unknown[]) => (sent.n++, { sent: jobs, remaining: [] })),
}));

import { outsideContent } from './render/printArea';
import { startJob } from './jobs';
import { useStore } from './store';
import { newDoc, makeText, makeShape } from './elements';
import { TEMPLATES, demoDoc } from './templates';
import type { LabelDoc, TextEl } from './types';

/** étiquette 2 × 1 pouces (406 × 203 u) */
function doc(patch: Partial<TextEl>, text = 'Bonjour'): LabelDoc {
  const d = newDoc({ name: 'Zone', widthIn: 2, heightIn: 1 });
  d.elements = [{ ...makeText(d, text), id: 't1', x: 20, y: 40, w: 200, fontSize: 30, align: 'left', rotation: 0, fit: 'wrapGrow', ...patch }];
  return d;
}
const ids = (d: LabelDoc, idx = [0]) => outsideContent(d, idx).map((i) => i.el.id);

describe('texte hors de la zone d’impression', () => {
  it('dedans : rien ; dehors de chaque côté : signalé', () => {
    expect(ids(doc({}))).toEqual([]);
    for (const p of [{ x: -30 }, { x: 380 }, { y: -20 }, { y: 190 }, { x: 900 }]) expect(ids(doc(p)), JSON.stringify(p)).toEqual(['t1']);
  });
  it('seule l’encre compte : boîte trop large mais texte court', () => {
    expect(ids(doc({ x: 200, w: 400 }))).toEqual([]);
    expect(ids(doc({ x: 200, w: 400, align: 'right' }))).toEqual(['t1']);
  });
  it('rotation : le texte tourne autour de son coin', () => {
    expect(ids(doc({ x: 10, rotation: 90 }))).toEqual(['t1']);
    expect(ids(doc({ x: 60, y: 20, rotation: 90 }))).toEqual([]);
  });
  it('élément masqué ou forme en fond perdu : ignorés', () => {
    expect(ids(doc({ x: 900, hidden: true }))).toEqual([]);
    const d = doc({});
    d.elements.push({ ...makeShape(d, 'rect'), x: -50 });
    expect(ids(d)).toEqual([]);
  });
  it('lot : seules les lignes trop longues', () => {
    const d = doc({ y: 150, w: 120 }, '{{Nom}}');
    d.data = { columns: ['Nom'], rows: [{ Nom: 'Vis' }, { Nom: 'Boulon hexagonal inox long' }, { Nom: 'Clou' }], checked: [true, true, true], copies: [1, 1, 1] };
    expect(outsideContent(d, [0, 1, 2]).map((i) => i.indices)).toEqual([[1]]);
  });
  it('étiquette ronde : texte dans un coin signalé, au centre non', () => {
    expect(ids({ ...doc({ x: 5, y: 2 }), round: true })).toEqual(['t1']);
    expect(ids({ ...doc({ x: 150, y: 85 }), round: true })).toEqual([]);
  });
  it('aucune fausse alerte sur les modèles fournis', () => {
    const bad = [{ id: 'démo', d: demoDoc() }, ...TEMPLATES.map((m) => ({ id: m.id, d: m.build() }))].map(({ id, d }) => [id, ids(d)] as const).filter(([, l]) => l.length);
    expect(bad).toEqual([]);
  });
});

describe('blocage de l’impression', () => {
  const ask = () => vi.waitFor(() => (useStore.getState().outsideAsk ? useStore.getState().outsideAsk! : Promise.reject(new Error('pas de fenêtre'))));
  beforeEach(() => {
    sent.n = 0;
    useStore.setState({ doc: doc({ x: 380 }), previewRow: 0, outsideAsk: null, selected: [], modal: 'print' });
  });
  it('annuler : rien n’est envoyé', async () => {
    const p = startJob('zebra');
    (await ask()).resolve('cancel');
    expect(await p).toBeNull();
    expect(sent.n).toBe(0);
  });
  it('corriger : rien n’est envoyé, l’élément est sélectionné', async () => {
    const p = startJob('zebra');
    const a = await ask();
    expect(a.editable).toBe(true);
    a.resolve('fix');
    expect(await p).toBeNull();
    expect(sent.n).toBe(0);
    expect(useStore.getState().selected).toEqual(['t1']);
    expect(useStore.getState().modal).toBeNull();
  });
  it('quand même : envoyé, et redemandé la fois suivante', async () => {
    const p = startJob('zebra');
    (await ask()).resolve('print');
    expect(await p).toBe(1);
    const q = startJob('zebra');
    (await ask()).resolve('cancel');
    await q;
    expect(sent.n).toBe(1);
  });
  it('ne plus demander : jusqu’à la modification de l’élément', async () => {
    const p = startJob('zebra');
    (await ask()).resolve('always');
    await p;
    expect(await startJob('zebra')).toBe(1);
    useStore.getState().updateEls(['t1'], { x: 390 });
    const q = startJob('zebra');
    (await ask()).resolve('cancel');
    expect(await q).toBeNull();
    expect(sent.n).toBe(2);
  });
  it('étiquette correcte : aucune question', async () => {
    useStore.setState({ doc: doc({}) });
    expect(await startJob('zebra')).toBe(1);
  });
  it('demande d’un autre outil : pause dans la file, sans fenêtre', async () => {
    const queue = { update: vi.fn(), problem: vi.fn(async () => 'cancel'), finish: vi.fn(), checkpoint: vi.fn(), isCancelled: () => false } as never as import('./printQueue').QueueCtl;
    expect(await startJob('zebra', { doc: doc({ x: 380 }), queue })).toBeNull();
    expect(queue.problem).toHaveBeenCalledWith(expect.stringContaining('hors de la zone'), true);
    expect(useStore.getState().outsideAsk).toBeNull();
    expect(sent.n).toBe(0);
  });
});
