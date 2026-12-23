/**
 * Zone d'impression : textes et codes qui sortent de l'étiquette, et textes coupés par leur
 * propre cadre ou leur cellule de tableau (lignes ou mots perdus, « … » compris).
 * On mesure ce qui est réellement imprimé (lignes de texte, barres), pas la boîte de
 * l'élément : une boîte vide qui dépasse ne gêne pas. Les formes et les images ne sont pas
 * contrôlées : un fond perdu est souvent voulu.
 */
import type { LabelDoc, LabelElement, TableEl, TextEl } from '../types';
import { encodeBarcode, encodeQr, qrPayload } from './codes';
import { dpiScale, elementHeight, elText, flowElements, hasFixedHeight, labelSizeU, layoutText, linearGeometry, tableColumns, tableRows } from './draw';
import { fontString, isCurved, textOffsetY } from './textLayout';
import { ctxFor, resolveText, type ResolveCtx } from './resolve';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Tolérance (u, 1/203 pouce) : 0,25 mm, l'imprécision normale d'une imprimante */
const TOL = 2;
/** Étiquette ronde : les coins d'une ligne de texte sont vides, on tolère un peu plus */
const ROUND_TOL = 1.03;

let mctx: CanvasRenderingContext2D | null = null;
/** Encre au-dessus et au-dessous du milieu de la ligne (textBaseline « middle ») */
function inkSpan(text: string, font: string, fs: number): [number, number] {
  mctx ??= document.createElement('canvas').getContext('2d')!;
  mctx.font = font;
  mctx.textBaseline = 'middle';
  const m = mctx.measureText(text);
  const ok = Number.isFinite(m.actualBoundingBoxAscent) && Number.isFinite(m.actualBoundingBoxDescent);
  return ok ? [m.actualBoundingBoxAscent, m.actualBoundingBoxDescent] : [fs * 0.38, fs * 0.38];
}

const clip = (b: Box, c: Box): Box | null => {
  const x = Math.max(b.x, c.x);
  const y = Math.max(b.y, c.y);
  const w = Math.min(b.x + b.w, c.x + c.w) - x;
  const h = Math.min(b.y + b.h, c.y + c.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
};

/** Ce qui est imprimé d'un élément, et si son cadre en coupe une partie */
interface Content {
  boxes: Box[];
  cut: boolean;
}
const whole = (...boxes: Box[]): Content => ({ boxes, cut: false });
/** L'encre `b`, rognée en `c`, perd-elle plus que la tolérance ? */
const loses = (b: Box, c: Box | null) => !c || b.w - c.w > TOL || b.h - c.h > TOL;

const alignedX = (align: string, left: number, center: number, right: number, w: number) => (align === 'center' ? center - w / 2 : align === 'right' ? right - w : left);

function textBoxes(el: TextEl, text: string, extra?: string[]): Content {
  if (!text.trim()) return whole();
  if (isCurved(el)) return whole({ x: 0, y: 0, w: el.w, h: el.h });
  const L = layoutText(el, text, extra);
  const font = fontString(el, L.fontSize);
  const oy = textOffsetY(el, L);
  const own = { x: 0, y: 0, w: el.w, h: L.h };
  const out: Box[] = [];
  let cut = L.truncated;
  L.lines.forEach((ln, i) => {
    if (!ln.text.trim()) return;
    const cy = oy + L.pad + i * L.lh + L.lh / 2;
    const [up, down] = inkSpan(ln.text, font, L.fontSize);
    const w = el.align === 'justify' && !ln.last ? el.w - L.pad * 2 : ln.width;
    const b: Box = { x: alignedX(el.align, L.pad, el.w / 2, el.w - L.pad, w), y: cy - up, w, h: up + down };
    // boîte fixe : le texte est déjà rogné à la boîte
    const c = hasFixedHeight(el) ? clip(b, own) : b;
    if (c) out.push(c);
    if (c !== b && loses(b, c)) cut = true;
  });
  return { boxes: out, cut };
}

function tableBoxes(el: TableEl, rctx: ResolveCtx): Content {
  const cw = tableColumns(el);
  const rh = tableRows(el);
  const out: Box[] = [];
  let cut = false;
  let y = 0;
  for (let r = 0; r < el.rows; r++) {
    let x = 0;
    for (let k = 0; k < el.cols; k++) {
      const txt = resolveText(el.cells[r]?.[k] ?? '', rctx);
      if (txt.trim()) {
        const font = fontString({ bold: !!el.headerRow && r === 0, italic: false, fontFamily: el.fontFamily }, el.fontSize);
        const [up, down] = inkSpan(txt, font, el.fontSize);
        const w = mctx!.measureText(txt).width;
        const pad = Math.max(0, el.strokeWidth) + el.fontSize * 0.3;
        const b = { x: alignedX(el.align, x + pad, x + cw[k] / 2, x + cw[k] - pad, w), y: y + rh[r] / 2 - up, w, h: up + down };
        const c = clip(b, { x, y, w: cw[k], h: rh[r] });
        if (c) out.push(c);
        if (loses(b, c)) cut = true;
      }
      x += cw[k];
    }
    y += rh[r];
  }
  return { boxes: out, cut };
}

/** Zones imprimées d'un élément, dans son repère (avant miroir et rotation) */
function contentBoxes(el: LabelElement, rctx: ResolveCtx): Content {
  const ds = dpiScale(rctx.doc);
  const matrix = (cols: number, rows: number): Content => {
    const m = Math.max(1, Math.floor(Math.min(el.w / cols, el.h / rows) * ds)) / ds;
    return whole({ x: 0, y: 0, w: cols * m, h: rows * m });
  };
  switch (el.type) {
    case 'text':
      return textBoxes(el, elText(el, rctx), rctx.doc.allergensExtra);
    case 'table':
      return tableBoxes(el, rctx);
    case 'barcode': {
      const enc = encodeBarcode(resolveText(el.value, rctx), el.symbology);
      if (enc.error !== undefined) return whole();
      if (enc.kind === 'matrix') return matrix(enc.cols, enc.rows);
      const g = linearGeometry(el.w, enc.modules, ds);
      return whole({ x: g.ox, y: 0, w: g.total, h: el.h });
    }
    case 'qr': {
      const q = encodeQr(resolveText(qrPayload(el), rctx), el.level);
      return q.error !== undefined ? whole() : matrix(q.cols, q.rows);
    }
    case 'mark':
      return whole({ x: 0, y: 0, w: el.w, h: el.h });
    default:
      return whole();
  }
}

/** Contenu dont dépend la position de l'encre, pour ne mesurer qu'une fois les textes identiques */
function contentKey(el: LabelElement, rctx: ResolveCtx): string {
  const content =
    el.type === 'text' ? elText(el, rctx) : el.type === 'barcode' ? resolveText(el.value, rctx) : el.type === 'qr' ? resolveText(qrPayload(el), rctx) : el.type === 'table' ? el.cells.map((r) => r.map((c) => resolveText(c ?? '', rctx)).join('\t')).join('\n') : '';
  return `${el.id}|${el.y}|${content}`;
}

/** « outside » : sort de l'étiquette ; « cut » : coupé par son propre cadre ; null : tout est imprimé */
export type LossReason = 'outside' | 'cut';

function lossOf(el: LabelElement, rctx: ResolveCtx): LossReason | null {
  const { boxes, cut } = contentBoxes(el, rctx);
  if (isOutside(el, boxes, rctx)) return 'outside';
  return cut ? 'cut' : null;
}

function isOutside(el: LabelElement, boxes: Box[], rctx: ResolveCtx): boolean {
  if (!boxes.length) return false;
  const { W, H } = labelSizeU(rctx.doc);
  const h = elementHeight(el, rctx);
  const a = ((el.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  // texte courbe et marques : leur boîte a des coins vides, le bord rond ne s'y applique pas
  const round = !!rctx.doc.round && el.type !== 'mark' && !(el.type === 'text' && isCurved(el));
  return boxes.some((b) =>
    [
      [b.x, b.y],
      [b.x + b.w, b.y],
      [b.x + b.w, b.y + b.h],
      [b.x, b.y + b.h],
    ].some(([px, py]) => {
      const lx = el.flipX ? el.w - px : px;
      const ly = el.flipY ? h - py : py;
      const x = el.x + lx * cos - ly * sin;
      const y = el.y + lx * sin + ly * cos;
      if (x < -TOL || y < -TOL || x > W + TOL || y > H + TOL) return true;
      return round && Math.hypot((x - W / 2) / (W / 2), (y - H / 2) / (H / 2)) > ROUND_TOL;
    }),
  );
}

export interface OutsideItem {
  /** élément du document */
  el: LabelElement;
  reason: LossReason;
  /** étiquettes du lot concernées */
  indices: number[];
}

/** Textes et codes imprimés incomplets (hors de l'étiquette ou coupés par leur cadre), pour les étiquettes demandées */
export function outsideContent(doc: LabelDoc, indices: number[]): OutsideItem[] {
  if (!doc.elements.some((e) => e.type !== 'shape' && e.type !== 'image')) return [];
  const seen = new Map<string, LossReason | null>();
  const found = new Map<string, { reason: LossReason; indices: number[] }>();
  for (const index of new Set(indices)) {
    const rctx = ctxFor(doc, index);
    for (const el of flowElements(doc, rctx)) {
      const key = contentKey(el, rctx);
      let out = seen.get(key);
      if (out === undefined) seen.set(key, (out = lossOf(el, rctx)));
      if (!out) continue;
      const f = found.get(el.id);
      if (!f) found.set(el.id, { reason: out, indices: [index] });
      else {
        f.indices.push(index);
        if (out === 'outside') f.reason = out;
      }
    }
  }
  return doc.elements.filter((e) => found.has(e.id)).map((el) => ({ el, ...found.get(el.id)! }));
}

/** Nombre d'étiquettes distinctes concernées */
export const outsideLabels = (items: OutsideItem[]) => new Set(items.flatMap((i) => i.indices)).size;
