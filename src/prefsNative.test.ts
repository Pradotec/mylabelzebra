import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mockIPC, clearMocks } from '@tauri-apps/api/mocks';
import * as zebra from './zebra';
import { prefGet, prefSet, restorePrefs } from './storage';

/** Fichier natif simulé */
let file: Record<string, unknown> = {};
const win = window as unknown as Record<string, unknown>;
/** Fermeture sans que la webview ait écrit son localStorage, puis nouvelle ouverture */
const restart = (keepLocal = false) => {
  if (!keepLocal) localStorage.clear();
  sessionStorage.clear();
  win.__MLZ_PREFS__ = JSON.parse(JSON.stringify(file));
  restorePrefs();
};
const settle = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => {
  file = {};
  localStorage.clear();
  sessionStorage.clear();
  mockIPC((cmd, args) => {
    const a = args as { key: string; value: unknown };
    if (cmd === 'pref_set') file[a.key] = a.value;
    return null;
  });
});
afterEach(() => {
  clearMocks();
  delete win.__TAURI_INTERNALS__;
  delete win.__MLZ_PREFS__;
});

describe('préférences de l’application de bureau', () => {
  it('imprimante, langage et options retrouvés même si le localStorage est perdu', async () => {
    const dev = zebra.addNetworkPrinter('Quai', '10.0.0.2');
    zebra.rememberPrinter(dev);
    zebra.saveSettings(dev, { lang: 'dp', langManual: true, flip: true });
    prefSet('printer', 'zebra');
    await settle();
    restart();
    expect(zebra.lastPrinter()?.uid).toBe(dev.uid);
    expect(zebra.printerLang(zebra.lastPrinter()!)).toBe('dp');
    expect(zebra.savedSettings(dev).flip).toBe(true);
    expect(prefGet('printer', 'none')).toBe('zebra');
  });
  it('la dernière valeur gagne', async () => {
    for (let i = 0; i < 20; i++) prefSet('n', i);
    await settle();
    expect(file.n).toBe(19);
  });
  it('mise à jour : les réglages déjà présents passent dans le fichier', async () => {
    localStorage.setItem('mlz.pref.printer', '"zebra"');
    restart(true);
    await settle();
    expect(file.printer).toBe('zebra');
  });
  it('un rechargement ne ramène pas les valeurs du démarrage', () => {
    file = { n: 1 };
    restart();
    prefSet('n', 2);
    restorePrefs();
    expect(prefGet('n', 0)).toBe(2);
  });
});

describe('langage gardé quand l’adresse change', () => {
  it('repris de l’imprimante du même nom, sans noirceur ni résolution', () => {
    zebra.saveSettings(zebra.networkDevice({ name: 'Atelier', host: '10.0.0.2', port: 9100 }), { lang: 'ipl', darkness: 12 });
    expect(zebra.savedSettings(zebra.networkDevice({ name: 'atelier', host: '10.0.0.9', port: 9100 }))).toEqual({ lang: 'ipl' });
    expect(zebra.savedSettings(zebra.networkDevice({ name: 'Autre', host: '10.0.0.9', port: 9100 }))).toEqual({});
  });
});
