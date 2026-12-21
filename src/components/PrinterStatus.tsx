/**
 * Imprimantes en ligne : vérification périodique (connexion seule, rien n'est imprimé),
 * résultats partagés entre la barre d'outils et la fenêtre Imprimante.
 */
import { useEffect, useSyncExternalStore } from 'react';
import * as zebra from '../zebra';
import { t } from '../i18n';

type Entry = zebra.OnlineState & { at: number };
const cache = new Map<string, Entry>();
const pending = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
const emit = () => {
  version++;
  listeners.forEach((l) => l());
};

/** Vérifie une imprimante (au plus une vérification en cours par imprimante). */
export async function refreshOnline(d: zebra.ZebraDevice): Promise<void> {
  if (pending.has(d.uid)) return;
  pending.add(d.uid);
  emit();
  try {
    const r = await zebra.checkOnline(d).catch(() => ({ state: 'unknown' as const }));
    cache.set(d.uid, { ...r, at: Date.now() });
  } finally {
    pending.delete(d.uid);
    emit();
  }
}

export const onlineOf = (uid: string) => cache.get(uid);
export const isChecking = (uid: string) => pending.has(uid);

/**
 * Suit l'état en ligne des imprimantes données : vérification immédiate, puis toutes les
 * `everyMs` tant que le composant est affiché (et que la fenêtre est visible).
 */
export function useOnline(devs: zebra.ZebraDevice[], everyMs = 20000, active = true) {
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
  const key = devs.map((d) => d.uid).join('|');
  useEffect(() => {
    if (!active || !devs.length) return;
    const run = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      devs.forEach((d) => void refreshOnline(d));
    };
    run();
    const id = setInterval(run, everyMs);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, everyMs, active]);
}

export function onlineText(d: zebra.ZebraDevice): { text: string; tone: 'ok' | 'err' | 'muted' } {
  const e = cache.get(d.uid);
  if (zebra.isSpool(d)) return { text: t('File du système (état non disponible)'), tone: 'muted' };
  if (!e) return { text: pending.has(d.uid) ? t('Vérification…') : t('État inconnu'), tone: 'muted' };
  if (e.state === 'online') return { text: e.ms != null && zebra.isNative(d) ? t('En ligne ({n} ms)', { n: e.ms }) : t('En ligne'), tone: 'ok' };
  if (e.state === 'offline') return { text: t('Hors ligne (port fermé)'), tone: 'err' };
  if (e.state === 'unreachable') return { text: t('Injoignable (éteinte ou hors réseau)'), tone: 'err' };
  return { text: zebra.isNative(d) ? t('État inconnu') : t('Pas de réponse via Browser Print'), tone: 'muted' };
}

/** Pastille d'état (verte, rouge, grise), avec le texte en info-bulle ou à côté. */
export function OnlineDot({ dev, label }: { dev: zebra.ZebraDevice; label?: boolean }) {
  const { text, tone } = onlineText(dev);
  return (
    <span className={'online ' + tone + (isChecking(dev.uid) ? ' checking' : '')} title={text} role="status" aria-label={text}>
      <span className="dot" aria-hidden="true" />
      {label && <span className="online-t">{text}</span>}
    </span>
  );
}
