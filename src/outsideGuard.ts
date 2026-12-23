/**
 * Garde-fou avant impression : un texte ou un code qui sort de l'étiquette, ou un texte
 * coupé par son cadre, bloque le
 * travail tant que l'utilisateur n'a pas choisi (corriger, annuler, imprimer quand même).
 */
import { useStore } from './store';
import { t } from './i18n';
import { elementLabel } from './elements';
import { outsideContent, outsideLabels, type OutsideItem } from './render/printArea';
import type { LabelDoc } from './types';
import type { QueueCtl } from './printQueue';

/** « Ne plus demander » : éléments acceptés tels quels, jusqu'à leur modification ou la fermeture de l'app */
const accepted = new Set<string>();
const signature = (doc: LabelDoc, items: OutsideItem[]) => JSON.stringify([doc.id, doc.widthIn, doc.heightIn, !!doc.round, items.map((i) => i.el)]);

export function outsideMessage(items: OutsideItem[]): string {
  const names = items.slice(0, 3).map((i) => `« ${elementLabel(i.el)} »`).join(', ') + (items.length > 3 ? '…' : '');
  const vars = { l: names, n: outsideLabels(items) };
  if (items.every((i) => i.reason === 'cut')) return t('Attention : texte coupé par son cadre ({l}), {n} étiquette(s) concernée(s).', vars);
  return t('Attention : texte ou code hors de la zone d’impression ({l}), {n} étiquette(s) concernée(s).', vars);
}

/**
 * true : le travail peut partir. `queue` : demande venue d'un autre outil, sans personne
 * devant l'écran ; le travail se met alors en pause dans la file d'impression.
 */
export async function confirmOutside(doc: LabelDoc, indices: number[], o: { queue?: QueueCtl; editable?: boolean } = {}): Promise<boolean> {
  const items = outsideContent(doc, indices);
  if (!items.length) return true;
  const sig = signature(doc, items);
  if (accepted.has(sig)) return true;
  if (o.queue) {
    const msg = outsideMessage(items);
    if ((await o.queue.problem(msg, true)) !== 'cancel') return true;
    o.queue.finish('cancelled', msg);
    return false;
  }
  const answer = await new Promise<OutsideAnswer>((resolve) => {
    useStore.setState({
      outsideAsk: {
        items,
        total: new Set(indices).size,
        editable: !!o.editable,
        resolve: (a) => {
          useStore.setState({ outsideAsk: null });
          resolve(a);
        },
      },
    });
  });
  if (answer === 'always') accepted.add(sig);
  if (answer === 'fix') showOutside(items);
  return answer === 'print' || answer === 'always';
}

/** Sélectionne les éléments fautifs, sur la première étiquette concernée */
export function showOutside(items: OutsideItem[]) {
  const st = useStore.getState();
  const first = items[0].indices[0];
  useStore.setState({ modal: null, ...(items.some((i) => i.indices.includes(st.previewRow)) ? {} : { previewRow: first }) });
  st.select(items.map((i) => i.el.id));
}

export type OutsideAnswer = 'print' | 'always' | 'fix' | 'cancel';

export interface OutsideAsk {
  items: OutsideItem[];
  /** étiquettes différentes du travail */
  total: number;
  /** le document est celui de l'éditeur : « Corriger » est possible */
  editable: boolean;
  resolve: (a: OutsideAnswer) => void;
}
