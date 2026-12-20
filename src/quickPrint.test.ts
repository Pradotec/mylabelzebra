import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('./jobs', () => ({ startJob: vi.fn(async () => 1) }));

import { quickPrint, quickPrefs, setQuickPrefs, quickOnlyCurrent, quickCount, defaultPrinterName, selectZebra } from './quickPrint';
import { startJob } from './jobs';
import { useStore } from './store';
import { newDoc, makeText } from './elements';
import * as zebra from './zebra';
import type { LabelDoc } from './types';

function withRows(n: number, copies = 1): LabelDoc {
  const d = newDoc({ name: 'Lot', widthIn: 2, heightIn: 1 });
  d.elements = [{ ...makeText(d, '{{SKU}}'), id: 't1' }];
  d.data = { columns: ['SKU'], rows: Array.from({ length: n }, (_, i) => ({ SKU: 'A' + i })), checked: Array(n).fill(true), copies: Array(n).fill(copies) };
  return d;
}

const start = vi.mocked(startJob);

beforeEach(() => {
  localStorage.clear();
  start.mockClear();
  useStore.setState({ doc: newDoc({ name: 'Simple', widthIn: 2, heightIn: 1 }), previewRow: 0, printer: 'computer', modal: null });
  zebra.rememberPrinter(null);
});

describe('impression rapide', () => {
  it('auto : l’étiquette seule sans lot, tout le lot sinon', () => {
    const p = quickPrefs();
    expect(p).toEqual({ enabled: true, scope: 'auto' });
    expect(quickOnlyCurrent(newDoc(), 0, p)).toBe(true);
    const lot = withRows(3, 2);
    expect(quickOnlyCurrent(lot, 0, p)).toBe(false);
    expect(quickCount(lot, 0, false)).toBe(6);
    expect(quickOnlyCurrent(lot, 0, { ...p, scope: 'current' })).toBe(true);
    expect(quickOnlyCurrent(newDoc(), 0, { ...p, scope: 'all' })).toBe(false);
  });

  it('les préférences sont mémorisées et rafraîchissent les boutons', () => {
    const rev = useStore.getState().quickRev;
    setQuickPrefs({ scope: 'current' });
    expect(quickPrefs().scope).toBe('current');
    expect(useStore.getState().quickRev).toBe(rev + 1);
  });

  it('imprime directement sur l’imprimante par défaut, sans fenêtre', async () => {
    useStore.setState({ doc: withRows(2) });
    await quickPrint();
    expect(start).toHaveBeenCalledWith('ordinateur', { onlyCurrent: false, copies: 1 });
    expect(useStore.getState().modal).toBeNull();
    useStore.setState({ printer: 'zebra' });
    await quickPrint('current');
    expect(start).toHaveBeenLastCalledWith('zebra', { onlyCurrent: true, copies: 1 });
  });

  it('sans imprimante par défaut, ou désactivée : ouvre la fenêtre d’impression', async () => {
    useStore.setState({ printer: 'none' });
    expect(defaultPrinterName()).toBeNull();
    await quickPrint();
    expect(start).not.toHaveBeenCalled();
    expect(useStore.getState().modal).toBe('print');
    useStore.setState({ printer: 'computer', modal: null });
    setQuickPrefs({ enabled: false });
    await quickPrint();
    expect(start).not.toHaveBeenCalled();
    expect(useStore.getState().modal).toBe('print');
  });

  it('choisir une Zebra en fait l’imprimante par défaut', () => {
    const dev: zebra.ZebraDevice = { name: 'ZD421 atelier', uid: 'tcp://10.0.0.5:9100', connection: 'network', deviceType: 'printer', provider: zebra.NATIVE_PROVIDER, manufacturer: 'Zebra', version: 0 };
    selectZebra(dev);
    expect(useStore.getState().printer).toBe('zebra');
    expect(defaultPrinterName()).toBe('ZD421 atelier');
  });
});
