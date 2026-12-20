/**
 * Impression rapide : le bouton « Imprimer » (et Ctrl+P) envoie directement à l'imprimante
 * par défaut, sans passer par la fenêtre d'impression. La fenêtre reste accessible
 * (flèche du bouton, Ctrl+Maj+P) et s'ouvre d'elle-même quand il faut décider quelque chose :
 * aucune imprimante choisie, mention obligatoire trop petite ou absente.
 */
import { useStore } from './store';
import { prefGet, prefSet } from './storage';
import { t } from './i18n';
import * as zebra from './zebra';
import { batchJobs } from './render/resolve';
import { incoPrintSummary } from './render/draw';
import { analyzeFood } from './food';
import { startJob } from './jobs';
import { useQueue, isActive } from './printQueue';
import type { LabelDoc } from './types';

/** Ce que le bouton envoie : le lot s'il y en a un (auto), l'étiquette affichée, ou tout le lot */
export type QuickScope = 'auto' | 'current' | 'all';

export interface QuickPrefs {
  /** false : le bouton ouvre la fenêtre d'impression, comme avant */
  enabled: boolean;
  scope: QuickScope;
}

const KEY = 'quickPrint';
const DEF: QuickPrefs = { enabled: true, scope: 'auto' };

export const quickPrefs = (): QuickPrefs => ({ ...DEF, ...prefGet<Partial<QuickPrefs>>(KEY, {}) });
export function setQuickPrefs(p: Partial<QuickPrefs>) {
  prefSet(KEY, { ...quickPrefs(), ...p });
  useStore.setState({ quickRev: useStore.getState().quickRev + 1 });
}

/** Le document a-t-il un lot (lignes de données ou série numérotée) ? */
export function hasBatch(doc: LabelDoc, row: number): boolean {
  return batchJobs(doc, row).length > 1 || !!doc.data?.rows.length;
}

/** Ce que le prochain clic imprimera : étiquette affichée seule, ou tout le lot */
export function quickOnlyCurrent(doc: LabelDoc, row: number, p = quickPrefs()): boolean {
  if (p.scope === 'current') return true;
  if (p.scope === 'all') return false;
  return !hasBatch(doc, row);
}

/** Copies de l'étiquette affichée : le réglage « copies » du document */
const docCopies = (doc: LabelDoc) => Math.max(1, Number(doc.copies) || 1);

/** Nombre d'étiquettes que le prochain clic imprimera */
export function quickCount(doc: LabelDoc, row: number, onlyCurrent = quickOnlyCurrent(doc, row)): number {
  if (onlyCurrent) return docCopies(doc);
  return batchJobs(doc, row).reduce((a, j) => a + j.copies, 0);
}

/** Nom de l'imprimante par défaut, ou null si aucune n'est choisie */
export function defaultPrinterName(): string | null {
  const { printer } = useStore.getState();
  if (printer === 'computer') return t('Cet ordinateur');
  if (printer === 'zebra') return zebra.lastPrinter()?.name ?? t('Imprimante Zebra');
  return null;
}

/**
 * Choisit une imprimante Zebra comme imprimante par défaut. Si ses réglages mémorisés
 * donnent une autre résolution que celle de l'étiquette, l'étiquette suit l'imprimante.
 */
export function selectZebra(dev: zebra.ZebraDevice) {
  const st = useStore.getState();
  zebra.rememberPrinter(dev);
  const s = zebra.savedSettings(dev);
  if (s.dpi && s.dpi !== st.doc.dpi && [203, 300, 600].includes(s.dpi)) {
    st.setDoc((d) => void (d.dpi = s.dpi!));
    st.toast(t('Résolution réglée sur {d} dpi pour {p}', { d: s.dpi, p: dev.name }));
  }
  st.set('printer', 'zebra');
}

/**
 * Raison d'ouvrir la fenêtre d'impression au lieu d'imprimer directement
 * (null : rien à vérifier, l'impression peut partir).
 */
export function quickBlocker(doc: LabelDoc, row: number, onlyCurrent: boolean): string | null {
  const jobs = onlyCurrent ? [{ index: row, copies: 1 }] : batchJobs(doc, row);
  if (incoPrintSummary(doc, jobs).labels > 0) return t('Mention obligatoire (INCO) trop petite : vérifiez avant d’imprimer.');
  const food = analyzeFood(doc, { indices: jobs.map((j) => j.index) });
  if (food.used && (food.missing.length || food.dateIssues.length)) return t('Étiquetage alimentaire incomplet : vérifiez avant d’imprimer.');
  return null;
}

/**
 * Lance un travail et appelle `onQueued` dès qu'il entre dans la file d'impression ;
 * la promesse se résout à la fin du travail.
 */
export async function runUntilQueued<T>(start: () => Promise<T>, onQueued: (ahead: number) => void): Promise<T> {
  const before = useQueue.getState().items;
  const known = new Set(before.map((i) => i.id));
  const ahead = before.filter((i) => isActive(i.status)).length;
  let queued = false;
  const unsub = useQueue.subscribe((s) => {
    if (queued || !s.items.some((i) => !known.has(i.id))) return;
    queued = true;
    onQueued(ahead);
  });
  try {
    return await start();
  } finally {
    unsub();
  }
}

/** Message quand un travail attend son tour derrière d'autres */
export const toastQueuedBehind = (ahead: number) =>
  ahead > 0 && useStore.getState().toast(t('Ajouté à la file d’impression : {n} travail(aux) avant celui-ci.', { n: ahead }), 'info');

const openDialog = () => useStore.getState().set('modal', 'print');

/**
 * Imprime tout de suite sur l'imprimante par défaut. `scope` force la portée
 * (menu du bouton) ; sinon la préférence s'applique.
 */
export async function quickPrint(scope?: 'current' | 'all'): Promise<void> {
  const st = useStore.getState();
  const p = quickPrefs();
  if (!scope && !p.enabled) return openDialog();
  if (st.printer === 'none') {
    st.toast(t('Choisissez d’abord une imprimante par défaut.'), 'info');
    return openDialog();
  }
  const onlyCurrent = scope ? scope === 'current' : quickOnlyCurrent(st.doc, st.previewRow, p);
  const why = quickBlocker(st.doc, st.previewRow, onlyCurrent);
  if (why) {
    st.toast(why, 'error');
    return openDialog();
  }
  await runUntilQueued(() => startJob(st.printer === 'zebra' ? 'zebra' : 'ordinateur', { onlyCurrent, copies: docCopies(st.doc) }), toastQueuedBehind);
}
