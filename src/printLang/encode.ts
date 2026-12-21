/**
 * Encodage d'une image 1 bit dans les langages d'imprimante autres que ZPL. L'étiquette
 * entière est envoyée en image (comme le mode ZPL « tout en image ») : le rendu est
 * identique au point près, quels que soient les polices et codes-barres de l'imprimante.
 *
 * Les chaînes produites suivent la convention « un caractère = un octet » (U+0000 à
 * U+00FF) : EPL et DP contiennent des données binaires, à envoyer avec `binary`.
 *
 * - EPL (Zebra EPL2, et émulation ESim des Honeywell / Intermec) : commande GW.
 * - DP (Honeywell / Intermec Direct Protocol et Fingerprint) : PRBUF, format « RLL buffer ».
 * - IPL (Intermec Printer Language) : Direct Graphics nibblisé (ASCII seul).
 */
import type { Bitmap } from '../zpl/gfa';

export type PrintLang = 'zpl' | 'epl' | 'dp' | 'ipl';

export interface LangImage {
  bitmap: Bitmap;
  copies: number;
}

export interface EncodeOptions {
  /** Retourne l'image de 180° (sens de sortie de l'imprimante) */
  flip?: boolean;
  /** EPL : bit à 1 = noir au lieu de 0 = noir */
  invert?: boolean;
  /** Noirceur ZPL 0-30 (convertie selon le langage) */
  darkness?: number;
  /** Vitesse ZPL en pouces/s */
  speed?: number;
}

const bit = (b: Bitmap, x: number, y: number) => b.bits[y * b.width + x];

/** Image retournée de 180°. */
export function rotate180(b: Bitmap): Bitmap {
  const bits = new Uint8Array(b.bits.length);
  for (let i = 0; i < bits.length; i++) bits[i] = b.bits[bits.length - 1 - i];
  return { width: b.width, height: b.height, bits };
}

const prep = (b: Bitmap, o: EncodeOptions) => (o.flip ? rotate180(b) : b);
const bytesToStr = (bytes: number[] | Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.slice(i, i + 8192));
  return s;
};
const clampInt = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));

// ---------------------------------------------------------------------------
// EPL2 / ESim
// ---------------------------------------------------------------------------

/** Octets GW d'une image : 8 points par octet, bit de poids fort à gauche, 0 = noir. */
export function eplGwBytes(b: Bitmap, invert = false): Uint8Array {
  const bpr = Math.ceil(b.width / 8);
  const out = new Uint8Array(bpr * b.height);
  for (let y = 0; y < b.height; y++)
    for (let bx = 0; bx < bpr; bx++) {
      let byte = 0;
      for (let k = 0; k < 8; k++) {
        const x = bx * 8 + k;
        if (x < b.width && bit(b, x, y)) byte |= 0x80 >> k;
      }
      out[y * bpr + bx] = invert ? byte : ~byte & 0xff;
    }
  return out;
}

export function encodeEpl(images: LangImage[], o: EncodeOptions = {}): string {
  let s = '';
  for (const { bitmap, copies } of images) {
    const b = prep(bitmap, o);
    const bpr = Math.ceil(b.width / 8);
    // le saut de ligne avant N termine une éventuelle commande incomplète
    s += '\nN\n';
    if (o.darkness != null) s += `D${clampInt(o.darkness / 2, 0, 15)}\n`;
    if (o.speed != null) s += `S${clampInt(o.speed, 1, 6)}\n`;
    s += `q${b.width}\nQ${b.height},24\n`;
    s += `GW0,0,${bpr},${b.height},` + bytesToStr(eplGwBytes(b, o.invert)) + '\n';
    s += `P${Math.max(1, copies)}\n`;
  }
  return s;
}

// ---------------------------------------------------------------------------
// Direct Protocol / Fingerprint : PRBUF, format RLL buffer
// ---------------------------------------------------------------------------

/** Plages d'une ligne : [blanc, noir, blanc, noir, …, blanc] (la dernière est blanche). */
function lineRuns(b: Bitmap, y: number): number[] {
  const runs: number[] = [];
  let color = 0;
  let n = 0;
  for (let x = 0; x < b.width; x++) {
    const v = bit(b, x, y) ? 1 : 0;
    if (v === color) n++;
    else {
      runs.push(n);
      color = v;
      n = 1;
    }
  }
  runs.push(n);
  if (runs.length % 2 === 0) runs.push(0); // termine par du blanc
  return runs;
}

/** Plages alternées (blanc d'abord) découpées à `max` par des plages vides de l'autre couleur. */
function splitRuns(runs: number[], firstMax: number): number[] {
  const out: number[] = [];
  runs.forEach((r, i) => {
    let max = i === 0 ? firstMax : 255;
    while (r > max) {
      out.push(max, 0);
      r -= max;
      max = 255;
    }
    out.push(r);
  });
  return out;
}

/** Données RLL (sans en-tête) : lignes identiques regroupées par 128 au plus. */
export function dpRll(b: Bitmap): number[] {
  const out: number[] = [];
  let y = 0;
  while (y < b.height) {
    const runs = lineRuns(b, y);
    let rep = 1;
    const same = (y2: number) => {
      for (let x = 0; x < b.width; x++) if (bit(b, x, y) !== bit(b, x, y2)) return false;
      return true;
    };
    while (rep < 128 && y + rep < b.height && same(y + rep)) rep++;
    if (rep > 1) {
      const r = (256 - rep) & 0xff; // -rep sur un octet signé
      out.push(r, ...splitRuns(runs, 255), r);
    } else {
      // début = petite plage blanche (0 à 127)
      out.push(...splitRuns(runs, 127));
    }
    y += rep;
  }
  return out;
}

/** Tampon PRBUF complet : « @ », format 2, largeur et hauteur (16 bits gros-boutiens), RLL. */
export function dpPrbuf(b: Bitmap): number[] {
  return [0x40, 2, (b.width >> 8) & 0xff, b.width & 0xff, (b.height >> 8) & 0xff, b.height & 0xff, ...dpRll(b)];
}

export function encodeDp(images: LangImage[], o: EncodeOptions = {}): string {
  let s = '';
  for (const { bitmap, copies } of images) {
    const buf = dpPrbuf(prep(bitmap, o));
    s += `PRPOS 0,0\nPRBUF ${buf.length}\n` + bytesToStr(buf) + '\n';
    s += copies > 1 ? `PRINTFEED ${copies}\n` : 'PRINTFEED\n';
  }
  return s;
}

// ---------------------------------------------------------------------------
// IPL : Direct Graphics (RLE par colonne, nibblisé)
// ---------------------------------------------------------------------------

const STX = '\x02';
const ETX = '\x03';
const ESC = '\x1b';

/** Nombre IPL : 1 octet bas (0x80|v) ou octet haut (0x40|v>>7) + octet bas ; 0 à 8191. */
function iplNum(v: number): number[] {
  v = clampInt(v, 0, 8191);
  return v < 128 ? [0x80 | v] : [0x40 | (v >> 7), 0x80 | (v & 127)];
}

/**
 * Flux RLE Direct Graphics : une colonne par x, chargée du bas vers le haut à partir de
 * l'origine (0, hauteur-1) ; colonnes identiques répétées (0x24), fin d'image 0x28.
 */
export function iplRle(b: Bitmap): number[] {
  const col = (x: number) => {
    // plages du bas vers le haut, blanc d'abord
    const runs: number[] = [];
    let color = 0;
    let n = 0;
    for (let y = b.height - 1; y >= 0; y--) {
      const v = bit(b, x, y) ? 1 : 0;
      if (v === color) n++;
      else {
        runs.push(n);
        color = v;
        n = 1;
      }
    }
    if (color === 1) runs.push(n); // un blanc final n'a pas besoin d'être envoyé
    return runs;
  };
  const out: number[] = [0x21, ...iplNum(0), ...iplNum(b.height - 1)];
  let x = 0;
  while (x < b.width) {
    const runs = col(x);
    const key = runs.join(',');
    let rep = 1;
    while (x + rep < b.width && col(x + rep).join(',') === key) rep++;
    if (runs.length) {
      out.push(0x26);
      for (const r of runs) out.push(...iplNum(r));
    }
    out.push(0x22);
    let left = rep - 1;
    while (left > 0) {
      const k = Math.min(8191, left);
      out.push(0x24, ...iplNum(k));
      left -= k;
    }
    x += rep;
  }
  out.push(0x28);
  return out;
}

const hex = (bytes: number[]) => bytes.map((v) => v.toString(16).toUpperCase().padStart(2, '0')).join('');

export function encodeIpl(images: LangImage[], o: EncodeOptions = {}): string {
  // mode avancé, puis format 1 vide créé en mode programme
  let s = `${STX}${ESC}C${ETX}${STX}${ESC}P${ETX}${STX}E1;F1;${ETX}${STX}R${ETX}`;
  for (const { bitmap, copies } of images) {
    const b = prep(bitmap, o);
    s += `${STX}${ESC}E1${ETX}${STX}\x18${ETX}`; // format 1, données effacées
    s += `${STX}${ESC}g1${hex(iplRle(b))}${ETX}`;
    s += `${STX}\x1e${Math.max(1, copies)}\x17${ETX}`; // quantité puis impression
  }
  return s;
}

/** Les données contiennent-elles des octets binaires (hors ASCII imprimable et sauts de ligne) ? */
export const LANG_BINARY: Record<PrintLang, boolean> = { zpl: false, epl: true, dp: true, ipl: false };

export function encodeImages(lang: Exclude<PrintLang, 'zpl'>, images: LangImage[], o: EncodeOptions = {}): string {
  if (lang === 'epl') return encodeEpl(images, o);
  if (lang === 'dp') return encodeDp(images, o);
  return encodeIpl(images, o);
}
