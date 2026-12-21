/**
 * Diagnostic d'une imprimante : en ligne ou non, langage réellement accepté (d'après ses
 * réponses), modèle, état (prête, en pause, plus de papier…), support (étiquettes à
 * intervalle, marque noire, continu ; thermique direct ou transfert).
 *
 * Les requêtes sont envoyées de la plus sûre à la moins sûre, chacune sur sa propre
 * connexion, et on s'arrête dès qu'un langage répond :
 *
 * 1. connexion seule (en ligne ?), puis page web de l'imprimante (modèle) ;
 * 2. ZPL `~HI`, `~HS`, `^HH` — ignorées par les autres langages ;
 * 3. IPL `<ENQ>` — un octet de contrôle, ignoré ailleurs ;
 * 4. EPL `UQ` ;
 * 5. Direct Protocol / Fingerprint `?VERSION$(1)` et `?PRSTAT` — en dernier, et jamais si
 *    l'imprimante est connue pour être en EPL (une ligne commençant par « P » y imprime).
 *
 * Si l'imprimante accepte la connexion sans répondre, on réessaie une fois après un court
 * délai (sortie de veille). Ce module ne dépend que d'un « transport » : l'envoi direct
 * de l'application de bureau, Browser Print, ou un simulateur dans les tests.
 */
import type { PrintLang } from './encode';
import { guessLang } from './detect';

export interface PingResult {
  online: boolean;
  ms: number;
  reason?: 'refused' | 'timeout' | 'unresolved' | 'error';
  message?: string;
}

export interface ProbeTransport {
  /** connexion seule ; absent = impossible à tester (Browser Print, file système) */
  ping?: () => Promise<PingResult>;
  /** envoie une commande et renvoie la réponse ('' sans réponse dans le délai) */
  query?: (cmd: string, ms: number) => Promise<string>;
  /** page d'accueil web de l'imprimante */
  http?: () => Promise<string>;
}

export type Reach = 'online' | 'offline' | 'unreachable' | 'unknown';

export interface Media {
  /** étiquettes à intervalle, marque noire, continu */
  kind?: 'gap' | 'mark' | 'continuous';
  /** thermique direct ou transfert thermique (ruban) */
  method?: 'direct' | 'transfer';
  widthDots?: number;
  lengthDots?: number;
  dpi?: number;
}

export interface Diagnosis {
  reach: Reach;
  /** durée de connexion */
  ms?: number;
  message?: string;
  /** l'imprimante a répondu à au moins une requête */
  answered: boolean;
  /** ne répondait pas au premier essai, a répondu après le délai de réveil */
  wokeUp?: boolean;
  /** langage confirmé par une réponse de l'imprimante */
  lang: PrintLang | null;
  /** langage retenu et sa source */
  best: PrintLang;
  source: 'reply' | 'web' | 'name' | 'default';
  model?: string;
  firmware?: string;
  /** titre de la page web de l'imprimante */
  web?: string;
  /** état lu (undefined : ce langage ne le donne pas, ou pas de réponse) */
  ready?: boolean;
  /** problèmes signalés (textes français, à passer par t()) */
  problems: string[];
  media?: Media;
  /** journal des échanges (dépannage) */
  log: { step: string; sent: string; reply: string }[];
}

export interface ProbeHints {
  name?: string;
  manufacturer?: string;
  model?: string;
  /** langage déjà réglé pour cette imprimante (évite la requête DP sur une EPL) */
  lang?: PrintLang;
}

export interface ProbeOptions {
  /** délai d'attente de chaque réponse */
  replyMs?: number;
  /** pause avant le second essai (sortie de veille) */
  wakeMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

// ---------------------------------------------------------------------------
// Lecture des réponses
// ---------------------------------------------------------------------------

const lines = (s: string) =>
  s
    .split(/[\x02\x03\r\n]+/)
    .map((x) => x.trim())
    .filter(Boolean);

/** ~HI : « ZT410-300dpi,V75.20.01Z,12,8176KB » */
export function parseZplHi(hi: string): { model?: string; firmware?: string; dpi?: number } | null {
  const l = lines(hi).find((x) => /,\s*V\d+\.\d+/.test(x));
  if (!l) return null;
  const f = l.split(',').map((x) => x.trim());
  const dpi = /(\d{3})\s*dpi/i.exec(f[0]);
  return { model: f[0] || undefined, firmware: f[1] || undefined, dpi: dpi ? +dpi[1] : undefined };
}

/** ~HS : papier, pause, tête, ruban ; null si la réponse est incomplète */
export function parseZplHs(raw: string): { problems: string[] } | null {
  const l = lines(raw);
  const f1 = (l[0] || '').split(',');
  const f2 = (l[1] || '').split(',');
  if (l.length < 2 || f1.length < 3 || f2.length < 4) return null;
  const problems: string[] = [];
  if (f1[1] === '1') problems.push('Plus de papier');
  if (f2[3] === '1') problems.push('Plus de ruban');
  if (f2[2] === '1') problems.push('Tête ouverte');
  if (f1[2] === '1') problems.push('En pause');
  return { problems };
}

/** ^HH : type de support, méthode d'impression, largeur et longueur */
export function parseZplHh(hh: string): Media {
  const m: Media = {};
  const type = /(GAP\/NOTCH|NON-CONTINUOUS|CONTINUOUS|MARK|WEB)[\s.]*MEDIA TYPE/i.exec(hh);
  if (type) m.kind = /CONTINUOUS/i.test(type[1]) && !/NON/i.test(type[1]) ? 'continuous' : /MARK/i.test(type[1]) ? 'mark' : 'gap';
  const meth = /(DIRECT-THERMAL|THERMAL-TRANS\.?)[\s.]*PRINT METHOD/i.exec(hh);
  if (meth) m.method = /DIRECT/i.test(meth[1]) ? 'direct' : 'transfer';
  const num = (re: RegExp) => {
    const r = re.exec(hh);
    return r ? +r[1] : undefined;
  };
  m.widthDots = num(/(\d+)[\s.]*PRINT WIDTH/i);
  m.lengthDots = num(/(\d+)[\s.]*LABEL LENGTH/i);
  const dpmm = num(/(\d+)\s*(?:DOTS\/MM|DPMM)/i);
  if (dpmm) m.dpi = Math.round(dpmm * 25.4);
  return m;
}

/** UQ (EPL) : modèle, micrologiciel, largeur q, longueur et intervalle Q */
export function parseEplUq(uq: string): { model?: string; firmware?: string; media: Media } | null {
  const l = lines(uq);
  const head = l.map((x) => /^(\S+)\s+(V\d+\.\d+\S*)/.exec(x)).find(Boolean);
  if (!head && !/^UKQ/m.test(uq)) return null;
  if (/,\s*V\d/.test(uq)) return null; // réponse ZPL
  const media: Media = {};
  const q = /\bq(\d+)\b/.exec(uq);
  if (q) media.widthDots = +q[1];
  const Q = /\bQ(\d+),\s*(B?)(\d+)/.exec(uq);
  if (Q) {
    media.lengthDots = +Q[1];
    media.kind = Q[2] ? 'mark' : +Q[3] === 0 ? 'continuous' : 'gap';
  }
  return { model: head?.[1], firmware: head?.[2], media };
}

/** <ENQ> (IPL) : un octet d'état */
const IPL_STATUS: Record<number, string | null> = {
  0x11: null, // prête / impression en cours
  0x1c: null, // étiquette à la pince (prête à retirer)
  0x13: null, // tampon plein (occupée)
  0x1d: null,
  0x19: 'Plus de papier',
  0x1f: 'Tête ouverte ou ruban',
  0x0f: 'Tête trop chaude',
  0x0e: 'Défaut de tête',
  0x08: 'Enrouleur plein',
};
export function parseIplEnq(r: string): { problems: string[] } | null {
  const c = [...r].map((x) => x.charCodeAt(0)).find((v) => v in IPL_STATUS);
  if (c == null || r.replace(/[\x00-\x1f]/g, '').trim()) return null;
  const p = IPL_STATUS[c];
  return { problems: p ? [p] : [] };
}

/** ?VERSION$(1) et ?PRSTAT (Fingerprint / Direct Protocol) */
export function parseDp(r: string): { model?: string; problems: string[] } | null {
  const l = lines(r).filter((x) => !/^\?|^ok$/i.test(x));
  const fam = l.find((x) => /^(P[CDMX]\d{2}[a-z]{0,2}|PM\d{2}[a-z]?|PX\d{1,3}[a-z]?|PD\d{2}[a-z]?)$/i.test(x));
  const st = [...l].reverse().find((x) => /^\d{1,4}$/.test(x));
  if (!fam && st == null) return null;
  const problems: string[] = [];
  if (st != null) {
    const v = +st;
    if (v & 1) problems.push('Tête ouverte');
    if (v & 128) problems.push('Plus de papier');
    else if (v & 4) problems.push('Pas d’étiquette sous le capteur');
    if (v & 8) problems.push('Plus de ruban');
    if (v & 64) problems.push('Bras avant levé');
    if (v & 16) problems.push('Tension de tête trop haute');
  }
  return { model: fam, problems };
}

/** Titre de la page web (balise <title>) et en-tête Server */
export function webTitle(html: string): string | undefined {
  const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const server = /^server:\s*(.+)$/im.exec(html)?.[1];
  const s = [t, server]
    .filter(Boolean)
    .map((x) => x!.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' · ');
  return s || undefined;
}

// ---------------------------------------------------------------------------
// Diagnostic
// ---------------------------------------------------------------------------

const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function diagnose(tr: ProbeTransport, hints: ProbeHints = {}, o: ProbeOptions = {}): Promise<Diagnosis> {
  const replyMs = o.replyMs ?? 1500;
  const d: Diagnosis = { reach: 'unknown', answered: false, lang: null, best: 'zpl', source: 'default', problems: [], log: [] };
  const nameGuess = guessLang(hints.name, hints.manufacturer, hints.model);
  const finish = (): Diagnosis => {
    const webGuess = d.web ? guessLang(d.web, d.model) : null;
    if (d.lang) [d.best, d.source] = [d.lang, 'reply'];
    else if (webGuess) [d.best, d.source] = [webGuess, 'web'];
    else if (nameGuess) [d.best, d.source] = [nameGuess, 'name'];
    return d;
  };

  // 1. en ligne ?
  if (tr.ping) {
    const p = await tr.ping();
    d.ms = p.ms;
    d.message = p.message;
    d.reach = p.online ? 'online' : p.reason === 'refused' ? 'offline' : 'unreachable';
    if (!p.online) return finish();
  }
  if (!tr.query) return finish();
  if (tr.http) {
    const html = await tr.http().catch(() => '');
    d.web = webTitle(html);
  }

  const ask = async (step: string, cmd: string) => {
    const reply = await tr.query!(cmd, replyMs).catch((e: unknown) => {
      d.message = (e as Error)?.message || String(e);
      return '';
    });
    d.log.push({ step, sent: cmd, reply });
    if (reply.trim() || /[\x05-\x1f]/.test(reply)) d.answered = true;
    return reply;
  };

  const attempt = async (full: boolean): Promise<boolean> => {
    // 2. ZPL
    const hi = parseZplHi(await ask('ZPL ~HI', '~HI'));
    if (hi) {
      d.lang = 'zpl';
      Object.assign(d, { model: hi.model, firmware: hi.firmware });
      const hs = parseZplHs(await ask('ZPL ~HS', '~HS'));
      if (hs) {
        d.problems = hs.problems;
        d.ready = !hs.problems.length;
      }
      const media = parseZplHh(await ask('ZPL ^HH', '^XA^HH^XZ'));
      d.media = { ...media, dpi: media.dpi ?? hi.dpi };
      return true;
    }
    // 3. IPL
    const enq = parseIplEnq(await ask('IPL <ENQ>', '\x05'));
    if (enq) {
      d.lang = 'ipl';
      d.problems = enq.problems;
      d.ready = !enq.problems.length;
      return true;
    }
    if (!full) return false;
    // 4. EPL
    const uq = parseEplUq(await ask('EPL UQ', '\nUQ\n'));
    if (uq) {
      d.lang = 'epl';
      Object.assign(d, { model: uq.model, firmware: uq.firmware, media: uq.media });
      return true;
    }
    // 5. Direct Protocol, sauf sur une imprimante connue en EPL
    const knownEpl = hints.lang === 'epl' || nameGuess === 'epl' || (d.web && guessLang(d.web) === 'epl');
    if (!knownEpl) {
      const dp = parseDp(await ask('DP ?VERSION$', '\r\n?VERSION$(1)\r\n?PRSTAT\r\n'));
      if (dp) {
        d.lang = 'dp';
        if (dp.model) d.model = dp.model;
        d.problems = dp.problems;
        d.ready = !dp.problems.length;
        return true;
      }
    }
    return false;
  };

  if (!(await attempt(true)) && !d.answered && d.reach !== 'unknown') {
    // connexion acceptée mais aucune réponse : peut-être en veille
    await (o.sleep ?? sleepMs)(o.wakeMs ?? 1500);
    if (await attempt(false)) d.wokeUp = true;
  }
  return finish();
}

/** Résumé court de l'état (français, à passer par t()) */
export function reachLabel(d: Pick<Diagnosis, 'reach' | 'answered' | 'ready' | 'problems' | 'lang'>): { text: string; tone: 'ok' | 'warn' | 'err' | 'muted' } {
  if (d.reach === 'offline') return { text: 'Hors ligne (port fermé)', tone: 'err' };
  if (d.reach === 'unreachable') return { text: 'Injoignable (éteinte ou hors réseau)', tone: 'err' };
  if (d.problems.length) return { text: d.problems.join(' · '), tone: 'warn' };
  if (d.ready) return { text: 'Prête', tone: 'ok' };
  if (d.answered) return { text: 'En ligne', tone: 'ok' };
  if (d.reach === 'online') return { text: 'En ligne, sans réponse (veille ou langage muet)', tone: 'warn' };
  return { text: 'État inconnu', tone: 'muted' };
}
