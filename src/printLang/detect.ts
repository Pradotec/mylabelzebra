/** Langage d'une imprimante : détection d'après le nom, le modèle ou sa réponse. */
import type { PrintLang } from './encode';

export type { PrintLang };

export const LANGS: { id: PrintLang; label: string; ext: string }[] = [
  { id: 'zpl', label: 'ZPL', ext: 'zpl' },
  { id: 'epl', label: 'EPL / ESim', ext: 'epl' },
  { id: 'dp', label: 'Direct Protocol (DP)', ext: 'dp' },
  { id: 'ipl', label: 'IPL', ext: 'ipl' },
];

export const langLabel = (l: PrintLang) => LANGS.find((x) => x.id === l)?.label ?? l.toUpperCase();

/**
 * Langage le plus probable d'après le nom, le modèle ou le fabricant de l'imprimante, ou
 * null si rien ne permet de le deviner. Une mention explicite (« EPL », « ESim », « DP »,
 * « Fingerprint », « IPL », « ZPL ») l'emporte sur le modèle.
 */
export function guessLang(...hints: (string | undefined)[]): PrintLang | null {
  const s = hints.filter(Boolean).join(' ');
  if (!s.trim()) return null;
  // mention explicite du langage (pilotes « ZDesigner GK420d (EPL) », « Honeywell PC42t (DP) »…)
  if (/\bZPL(?:\s*II)?\b/i.test(s)) return 'zpl';
  if (/\b(EPL2?|ESim)\b/i.test(s)) return 'epl';
  if (/\b(DP|Direct\s*Protocol|Fingerprint|FP)\b/i.test(s)) return 'dp';
  if (/\bIPL\b/i.test(s)) return 'ipl';
  // anciens modèles Intermec : IPL par défaut
  if (/\b(3[2-6]\d\d[a-z]?|4[0-4]\d\d[a-z]?|PF[248]i|PM4i|PX[46]i|PD4[12]|PC4[01]|EasyCoder)\b/i.test(s) && /intermec|easycoder|\bP[FMXDC]\d/i.test(s)) return 'ipl';
  // Honeywell / Intermec récents (Fingerprint et Direct Protocol par défaut)
  if (/honeywell|intermec|\b(PC4[23]|PC23|PM4[235]|PD4[35]|PX[46]E?|PX940|PM23|PM45)\w*\b/i.test(s)) return 'dp';
  // Zebra EPL d'origine
  // (les LP / TLP 2xxx « -Z » et les GK / GC / GX existent en ZPL : ZPL par défaut)
  if (/\bT?LP\s?2\d{3}(?![-\s]?Z\b)/i.test(s)) return 'epl';
  if (/zebra|zdesigner|\b(Z[DTMQ]\d{2,3}|GK4|GX4|GC4|ZT\d)/i.test(s)) return 'zpl';
  return null;
}

/** Réponse d'une imprimante à une requête de configuration → langage reconnu. */
export function langFromResponse(lang: PrintLang, reply: string): boolean {
  const r = reply.trim();
  if (!r) return false;
  // ~HI : « \x02ZT410-300dpi,V75.20.01Z,12,8176KB\x03 » ; UQ : « UKQ1935HLU V4.70.1A … »
  if (lang === 'zpl') return /^\x02?[^\r\n]*,V\d/.test(r) || /\bV\d+\.\d+\.\d+Z\b/.test(r);
  if (lang === 'epl') return /^UKQ|\bV\d+\.\d+/m.test(r) && !/,V\d/.test(r);
  return false;
}
