import { describe, expect, it } from 'vitest';
import type { Bitmap } from '../zpl/gfa';
import { dpPrbuf, dpRll, encodeDp, encodeEpl, encodeIpl, eplGwBytes, iplRle, rotate180 } from './encode';
import { guessLang, langFromResponse } from './detect';

/** Image à partir de lignes « #. » */
function bm(rows: string[]): Bitmap {
  const width = rows[0].length;
  const bits = new Uint8Array(width * rows.length);
  rows.forEach((r, y) => [...r].forEach((c, x) => (bits[y * width + x] = c === '#' ? 1 : 0)));
  return { width, height: rows.length, bits };
}

/** Image aléatoire, avec des lignes et des colonnes répétées. */
function random(w: number, h: number, seed = 1): Bitmap {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const bits = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    if (y > 0 && rnd() < 0.4) {
      bits.copyWithin(y * w, (y - 1) * w, y * w);
      continue;
    }
    let v = 0;
    for (let x = 0; x < w; x++) {
      if (rnd() < 0.05) v ^= 1;
      bits[y * w + x] = v;
    }
  }
  return { width: w, height: h, bits };
}

/** Décodeur RLL (règles du manuel Fingerprint, « PRBUF Protocol »). */
function decodeRll(data: number[], width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  let i = 0;
  let y = 0;
  const signed = (v: number) => (v > 127 ? v - 256 : v);
  while (y < height) {
    const start = signed(data[i++]);
    const rep = start < 0 ? -start : 1;
    const line = new Uint8Array(width);
    let x = 0;
    let color = 0;
    if (start >= 0) {
      x = start; // petite plage blanche
      color = 1;
    }
    // plages alternées jusqu'à la largeur, la dernière blanche (aucune si le début suffit)
    const startOnly = start >= 0 && x === width;
    while (!startOnly) {
      const n = data[i++];
      for (let k = 0; k < n; k++) line[x + k] = color;
      x += n;
      if (x > width) throw new Error('ligne trop longue');
      if (color === 0 && x === width) break;
      color ^= 1;
    }
    if (start < 0) expect(signed(data[i++])).toBe(start);
    for (let r = 0; r < rep; r++) out.set(line, (y + r) * width);
    y += rep;
  }
  expect(i).toBe(data.length);
  return out;
}

/** Décodeur Direct Graphics IPL (annexe E) → image. */
function decodeIpl(data: number[], width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  let i = 0;
  const num = () => {
    let v = data[i++];
    if (v >= 0x40 && v < 0x80) v = ((v & 0x3f) << 7) | (data[i++] & 0x7f);
    else v &= 0x7f;
    return v;
  };
  let x = 0;
  let y0 = 0;
  let last: number[] = [];
  let cur: number[] = [];
  for (;;) {
    const c = data[i++];
    if (c === 0x21) {
      x = num();
      y0 = num();
    } else if (c === 0x26 || c === 0x25) {
      let color = c === 0x25 ? 1 : 0;
      let y = y0;
      cur = [];
      while (i < data.length && data[i] >= 0x40) {
        const n = num();
        for (let k = 0; k < n; k++, y--) if (color) cur.push(y);
        color ^= 1;
      }
    } else if (c === 0x22) {
      for (const y of cur) out[y * width + x] = 1;
      last = cur;
      cur = [];
      x++;
    } else if (c === 0x24) {
      const n = num();
      for (let k = 0; k < n; k++, x++) for (const y of last) out[y * width + x] = 1;
    } else if (c === 0x28) break;
    else throw new Error('commande inconnue ' + c.toString(16));
  }
  expect(i).toBe(data.length);
  expect(height).toBeGreaterThan(0);
  return out;
}

describe('EPL (GW)', () => {
  it('0 = noir, bit de poids fort à gauche, ligne complétée à l’octet', () => {
    const b = bm(['#.........', '.#########']);
    expect([...eplGwBytes(b)]).toEqual([0x7f, 0xff, 0x80, 0x3f]);
    expect([...eplGwBytes(b, true)]).toEqual([0x80, 0x00, 0x7f, 0xc0]);
  });

  it('programme : taille, image binaire, copies', () => {
    const s = encodeEpl([{ bitmap: bm(['#'.repeat(16)]), copies: 3 }], { darkness: 20, speed: 4 });
    expect(s).toBe('\nN\nD10\nS4\nq16\nQ1,24\nGW0,0,2,1,\x00\x00\nP3\n');
  });
});

describe('Direct Protocol (PRBUF)', () => {
  it('suit les exemples du manuel', () => {
    expect(dpRll(bm(['.#.#.#.#']))).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 0]);
    expect(dpRll(bm(['##..##..']))).toEqual([0, 2, 2, 2, 2]);
    // ligne répétée : début et fin = -n
    expect(dpRll(bm(['..##..##', '..##..##']))).toEqual([254, 2, 2, 2, 2, 0, 254]);
  });

  it('découpe les longues plages (800 points noirs, 128 lignes)', () => {
    const b = bm(Array.from({ length: 128 }, () => '#'.repeat(800)));
    expect(dpRll(b)).toEqual([128, 0, 255, 0, 255, 0, 255, 0, 35, 0, 128]);
  });

  it('en-tête « @ », format 2, largeur et hauteur gros-boutiennes', () => {
    const b = bm(Array.from({ length: 212 }, () => '.'.repeat(515)));
    expect(dpPrbuf(b).slice(0, 6)).toEqual([0x40, 0x02, 0x02, 0x03, 0x00, 0xd4]);
  });

  it('aller-retour exact sur une image quelconque', () => {
    for (const [w, h, seed] of [[203, 97, 1], [832, 300, 7], [9, 260, 3]]) {
      const b = random(w, h, seed);
      expect(decodeRll(dpRll(b), w, h)).toEqual(b.bits);
    }
    const white = bm(Array.from({ length: 3 }, () => '.'.repeat(600)));
    expect(decodeRll(dpRll(white), 600, 3)).toEqual(white.bits);
  });

  it('programme : PRBUF avec le nombre d’octets exact, puis PRINTFEED', () => {
    const s = encodeDp([{ bitmap: bm(['#.']), copies: 2 }]);
    expect(s).toBe('PRPOS 0,0\nPRBUF 9\n@\x02\x00\x02\x00\x01\x00\x01\x01\nPRINTFEED 2\n');
  });
});

describe('IPL (Direct Graphics)', () => {
  it('colonnes du bas vers le haut, colonnes identiques répétées', () => {
    // 3 lignes, 4 colonnes : colonne 0 noire en bas, 1 et 2 identiques, 3 vide
    const b = bm(['.##.', '.##.', '#...']);
    expect(iplRle(b)).toEqual([0x21, 0x80, 0x82, 0x26, 0x80, 0x81, 0x22, 0x26, 0x81, 0x82, 0x22, 0x24, 0x81, 0x22, 0x28]);
  });

  it('aller-retour exact, nombres sur deux octets', () => {
    for (const [w, h, seed] of [[150, 400, 2], [40, 40, 5]]) {
      const b = random(w, h, seed);
      expect(decodeIpl(iplRle(b), w, h)).toEqual(b.bits);
    }
  });

  it('programme ASCII : format vide, image nibblisée, quantité', () => {
    const s = encodeIpl([{ bitmap: bm(['#']), copies: 5 }]);
    expect(s).toBe('\x02\x1bC\x03\x02\x1bP\x03\x02E1;F1;\x03\x02R\x03' + '\x02\x1bE1\x03\x02\x18\x03' + '\x02\x1bg12180802680812228\x03' + '\x02\x1e5\x17\x03');
    expect([...s].every((c) => c.charCodeAt(0) < 0x80)).toBe(true);
  });
});

describe('rotation', () => {
  it('180°', () => {
    expect(rotate180(bm(['#.', '..'])).bits).toEqual(bm(['..', '.#']).bits);
  });
});

describe('détection du langage', () => {
  it.each([
    ['ZDesigner ZD421-203dpi ZPL', 'zpl'],
    ['Zebra ZT410', 'zpl'],
    ['ZDesigner GK420d (EPL)', 'epl'],
    ['Zebra LP 2844', 'epl'],
    ['Zebra LP 2844-Z', 'zpl'],
    ['ZDesigner GK420d', 'zpl'],
    ['LP2844', 'epl'],
    ['Honeywell PC42t (ESim)', 'epl'],
    ['Honeywell PC42t', 'dp'],
    ['Intermec PM43 (DP)', 'dp'],
    ['Intermec PM43', 'dp'],
    ['Intermec PD43c IPL', 'ipl'],
    ['Intermec PF4i', 'ipl'],
    ['Intermec EasyCoder 3400e', 'ipl'],
    ['Imprimante bureau HP', null],
  ])('%s → %s', (name, lang) => {
    expect(guessLang(name)).toBe(lang);
  });

  it('reconnaît les réponses ~HI et UQ', () => {
    expect(langFromResponse('zpl', '\x02ZT410-300dpi,V75.20.01Z,12,8176KB\x03')).toBe(true);
    expect(langFromResponse('zpl', '')).toBe(false);
    expect(langFromResponse('epl', 'UKQ1935HLU     V4.70.1A\r\nS/N: 42A000000\r\n')).toBe(true);
    expect(langFromResponse('epl', '\x02ZT410-300dpi,V75.20.01Z,12,8176KB\x03')).toBe(false);
  });
});
