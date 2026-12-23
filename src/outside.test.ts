import { describe, it, expect, beforeEach, vi } from 'vitest';

const sent = vi.hoisted(() => ({ n: 0 }));
vi.mock('./actions', async (orig) => ({
  ...(await orig<typeof import('./actions')>()),
  sendJobsToZebra: vi.fn(async (_d: unknown, jobs: unknown[]) => (sent.n++, { sent: jobs, remaining: [] })),
}));

import { outsideContent } from './render/printArea';
import { startJob } from './jobs';
import { useStore } from './store';
import { newDoc, makeText, makeShape, makeTable } from './elements';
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
  const reasons = (d: LabelDoc) => outsideContent(d, [0]).map((i) => i.reason);
  const long = 'Boulon hexagonal inox très long avec rondelle et écrou';
  it('texte coupé par son propre cadre, avec ou sans « … »', () => {
    for (const ellipsis of [true, false]) {
      expect(reasons(doc({ fit: 'none', w: 100, h: 35, ellipsis }, long))).toEqual(['cut']);
      expect(reasons(doc({ fit: 'shrinkLine', w: 60, h: 35, minFontSize: 28, ellipsis }, long))).toEqual(['cut']);
      expect(reasons(doc({ fit: 'wrapGrow', w: 100, y: 5, maxLines: 1, ellipsis }, long))).toEqual(['cut']);
    }
    expect(reasons(doc({ fit: 'none', h: 10 }))).toEqual(['cut']); // ligne plus haute que le cadre
  });
  it('texte réduit ou à la ligne qui tient dans son cadre : rien', () => {
    expect(reasons(doc({ fit: 'wrapShrink', w: 300, h: 100, minFontSize: 5 }, long))).toEqual([]);
    expect(reasons(doc({ fit: 'none', w: 200, h: 35 }))).toEqual([]);
  });
  it('hors de l’étiquette l’emporte sur coupé', () => {
    expect(reasons(doc({ fit: 'none', x: 380, w: 100, h: 35 }, long))).toEqual(['outside']);
  });
  it('tableau : texte plus large que sa cellule', () => {
    const d = doc({});
    const tb = { ...makeTable(d, 1, 2), id: 'tb', x: 10, y: 10, w: 200, h: 50, fontSize: 20 };
    d.elements = [{ ...tb, cells: [['A', 'B']] }];
    expect(reasons(d)).toEqual([]);
    d.elements = [{ ...tb, cells: [[long, 'B']] }];
    expect(reasons(d)).toEqual(['cut']);
  });
  it('aucune fausse alerte sur les modèles fournis', () => {
    // « nutrition » : les largeurs simulées des tests sont plus grandes que celles d'Arial ;
    // avec la vraie police, « 1 520 kJ / 360 kcal » (158 u) tient dans sa cellule (182 u)
    const bad = [{ id: 'démo', d: demoDoc() }, ...TEMPLATES.map((m) => ({ id: m.id, d: m.build() }))].map(({ id, d }) => [id, outsideContent(d, [0]).filter((i) => !(id === 'nutrition' && i.reason === 'cut')).map((i) => i.el.id)] as const).filter(([, l]) => l.length);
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
