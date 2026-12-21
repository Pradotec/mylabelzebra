/**
 * Langage d'impression d'une imprimante (ZPL, EPL / ESim, Direct Protocol, IPL) :
 * détection d'après le nom et le modèle, et génération des étiquettes dans ce langage.
 */
import type { LabelDoc } from '../types';
import { labelSizeDots, renderLabel, rollColumns, rollRows } from '../render/draw';
import { canvasToBitmap, type Bitmap } from '../zpl/gfa';
import { rollGeometryDots } from '../zpl/generate';
import { encodeImages, type EncodeOptions, type LangImage, type PrintLang } from './encode';

export { LANG_BINARY, type PrintLang } from './encode';
export { LANGS, langLabel, guessLang, langFromResponse } from './detect';

/** Image 1 bit d'une étiquette à la résolution d'impression. */
function labelBitmap(doc: LabelDoc, index: number): Bitmap {
  const { W, H } = labelSizeDots(doc);
  return canvasToBitmap(renderLabel(doc, { index, mono: true, pixelSize: { W, H } }));
}

/** Images à imprimer : une par étiquette (ou par rangée du rouleau à plusieurs colonnes). */
export function jobImages(doc: LabelDoc, jobs: { index: number; copies: number }[]): LangImage[] {
  const cache = new Map<number, Bitmap>();
  const of = (i: number) => {
    let b = cache.get(i);
    if (!b) cache.set(i, (b = labelBitmap(doc, i)));
    return b;
  };
  const cols = rollColumns(doc);
  if (cols <= 1) return jobs.filter((j) => j.copies > 0).map((j) => ({ bitmap: of(j.index), copies: j.copies }));
  const geo = rollGeometryDots(doc);
  return rollRows(jobs, cols).map((row) => {
    const bits = new Uint8Array(geo.totalW * geo.H);
    row.slots.forEach((idx, k) => {
      const b = of(idx);
      for (let y = 0; y < Math.min(b.height, geo.H); y++)
        for (let x = 0; x < b.width && geo.offsets[k] + x < geo.totalW; x++) bits[y * geo.totalW + geo.offsets[k] + x] = b.bits[y * b.width + x];
    });
    return { bitmap: { width: geo.totalW, height: geo.H, bits }, copies: row.count };
  });
}

/** Programme complet des étiquettes dans un langage autre que ZPL. */
export function generateJobsLang(doc: LabelDoc, jobs: { index: number; copies: number }[], lang: Exclude<PrintLang, 'zpl'>, o: EncodeOptions = {}): string {
  return encodeImages(lang, jobImages(doc, jobs), o);
}
