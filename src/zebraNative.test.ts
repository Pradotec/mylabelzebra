import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mockIPC, clearMocks } from '@tauri-apps/api/mocks';
import * as zebra from './zebra';
import { isDesktop } from './platform';
import { downloadText } from './util';

/** Appels reçus par le côté « Rust » simulé */
let calls: { cmd: string; args: unknown }[] = [];
let hsResponse = '\x02030,0,0,1245,000,0,0,0,000,0,0,0\x03\r\n\x02000,0,0,0,0,2,4,0,00000000,1,000\x03\r\n';

function desktop() {
  mockIPC((cmd, args) => {
    if (cmd === 'pref_set') return null; // préférences : voir prefsNative.test.ts
    calls.push({ cmd, args });
    if (cmd === 'printers_system') return [{ name: 'ZDesigner GK420d', uid: 'spool://ZDesigner GK420d', isDefault: true }];
    if (cmd === 'printer_query') return hsResponse;
    if (cmd === 'save_file') return '/tmp/etiquette.zpl';
    return null;
  });
}

beforeEach(() => {
  calls = [];
  localStorage.clear();
  // Browser Print absent
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }),
  );
});
afterEach(() => {
  clearMocks();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  vi.unstubAllGlobals();
});

describe('adresse d’imprimante réseau', () => {
  it('accepte IP, nom d’hôte, port et IPv6', () => {
    expect(zebra.parseNetworkAddress('192.168.1.50')).toEqual({ host: '192.168.1.50', port: 9100 });
    expect(zebra.parseNetworkAddress(' zebra.local:6101 ')).toEqual({ host: 'zebra.local', port: 6101 });
    expect(zebra.parseNetworkAddress('tcp://10.0.0.2:9100/')).toEqual({ host: '10.0.0.2', port: 9100 });
    expect(zebra.parseNetworkAddress('fe80::1')).toEqual({ host: 'fe80::1', port: 9100 });
    expect(zebra.parseNetworkAddress('[fe80::1]:9101')).toEqual({ host: 'fe80::1', port: 9101 });
  });
  it('refuse les adresses invalides', () => {
    for (const bad of ['', 'http://x/y', 'a b', 'h:0', 'h:70000', 'h:abc', 'h/../x']) expect(zebra.parseNetworkAddress(bad), bad).toBeNull();
  });
  it('identifiant tcp:// compris par le côté Rust (IPv6 entre crochets)', () => {
    expect(zebra.networkUid({ host: '10.0.0.2', port: 9100 })).toBe('tcp://10.0.0.2:9100');
    expect(zebra.networkUid({ host: 'fe80::1', port: 9100 })).toBe('tcp://[fe80::1]:9100');
  });
});

describe('navigateur', () => {
  it('pas d’application de bureau : Browser Print seul, absent → erreur dédiée', async () => {
    expect(isDesktop()).toBe(false);
    await expect(zebra.listPrinters()).rejects.toBeInstanceOf(zebra.BrowserPrintMissing);
  });
});

describe('application de bureau', () => {
  beforeEach(desktop);

  it('liste réseau + système, sans Browser Print et sans erreur', async () => {
    expect(isDesktop()).toBe(true);
    zebra.addNetworkPrinter('Quai 1', '192.168.1.50');
    const list = await zebra.listPrinters();
    expect(list.map((d) => [d.name, d.uid])).toEqual([
      ['Quai 1', 'tcp://192.168.1.50:9100'],
      ['ZDesigner GK420d', 'spool://ZDesigner GK420d'],
    ]);
    expect(list.every(zebra.isNative)).toBe(true);
    expect(await zebra.isAvailable()).toBe(true);
  });

  it('imprimante par défaut : la première imprimante réseau (jamais une imprimante du système)', async () => {
    expect(await zebra.getDefaultPrinter()).toBeNull();
    zebra.addNetworkPrinter('', 'zebra.local');
    expect((await zebra.getDefaultPrinter())?.uid).toBe('tcp://zebra.local:9100');
  });

  it('ajouter deux fois la même adresse la renomme ; retirer oublie aussi l’imprimante mémorisée', () => {
    const d = zebra.addNetworkPrinter('A', '10.0.0.2');
    zebra.addNetworkPrinter('B', '10.0.0.2:9100');
    expect(zebra.networkPrinters()).toEqual([{ name: 'B', host: '10.0.0.2', port: 9100 }]);
    zebra.rememberPrinter(d);
    zebra.removeNetworkPrinter(d.uid);
    expect(zebra.networkPrinters()).toEqual([]);
    expect(zebra.lastPrinter()).toBeNull();
  });

  it('écriture et état ~HS passent par les commandes natives', async () => {
    const dev = zebra.addNetworkPrinter('', '10.0.0.2');
    await zebra.write(dev, '^XA^XZ', 30000);
    expect(calls[calls.length - 1]).toEqual({ cmd: 'printer_write', args: { uid: 'tcp://10.0.0.2:9100', data: '^XA^XZ', timeoutMs: 30000 } });
    const r = await zebra.checkReady(dev);
    expect(r.state).toBe('ready');
    expect(calls[calls.length - 1]?.cmd).toBe('printer_query');
    hsResponse = '\x02030,1,0,1245,000,0,0,0,000,0,0,0\x03\r\n\x02000,0,1,0,0,2,4,0,00000000,1,000\x03\r\n';
    const r2 = await zebra.checkReady(dev);
    expect(r2.state === 'notReady' && r2.problems).toEqual(['Plus de papier', 'Tête ouverte']);
  });

  it('imprimante du système : état non interrogé, envoi sans confirmation', async () => {
    const spool = (await zebra.listPrinters()).find(zebra.isSpool)!;
    calls = [];
    expect(await zebra.checkReady(spool)).toEqual({ state: 'unknown', unsupported: true });
    expect(await zebra.query(spool, '~HI')).toBe('');
    expect(calls).toEqual([]);
  });

  it('téléchargement → boîte « Enregistrer sous » native', async () => {
    downloadText('^XA^XZ', 'étiquette.zpl');
    await vi.waitFor(() => expect(calls.some((c) => c.cmd === 'save_file')).toBe(true));
  });

  it('langage : deviné d’après le nom, choisi, envoi binaire en un octet par caractère', async () => {
    const honey = zebra.addNetworkPrinter('Honeywell PC42t', '10.0.0.3');
    expect(zebra.printerLang(honey)).toBe('dp');
    const quai = zebra.addNetworkPrinter('Quai 2', '10.0.0.4');
    expect(zebra.printerLang(quai)).toBe('zpl');
    zebra.saveSettings(quai, { lang: 'epl' });
    expect(zebra.printerLang(quai)).toBe('epl');
    await zebra.write(quai, 'GW\xff\x00', 30000, true);
    expect(calls[calls.length - 1]).toEqual({ cmd: 'printer_write', args: { uid: 'tcp://10.0.0.4:9100', data: 'GW\xff\x00', timeoutMs: 30000, binary: true } });
  });

  it('diagnostic et état en ligne passent par les commandes natives', async () => {
    const dev = zebra.addNetworkPrinter('', '10.0.0.5');
    mockIPC((cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === 'printer_ping') return { online: true, ms: 7 };
      if (cmd === 'printer_http') return '<title>Honeywell PC43t</title>';
      if (cmd === 'printer_query') return (args as { cmd: string }).cmd.includes('UQ') ? 'UKQ1935HLU     V4.70.1A\r\nq816 Q1218,25\r\n' : '';
      return null;
    });
    expect(await zebra.checkOnline(dev)).toEqual({ state: 'online', ms: 7, message: undefined });
    const d = await zebra.diagnosePrinter(dev, { replyMs: 50, wakeMs: 0 });
    expect(d).toMatchObject({ reach: 'online', lang: 'epl', source: 'reply', web: 'Honeywell PC43t', media: { widthDots: 816, lengthDots: 1218, kind: 'gap' } });
    expect(calls.filter((c) => c.cmd === 'printer_query').map((c) => (c.args as { cmd: string }).cmd)).toEqual(['~HI', '\x05', '\nUQ\n']);
    mockIPC((cmd) => (cmd === 'printer_ping' ? { online: false, ms: 2500, reason: 'timeout', message: 'délai' } : ''));
    expect((await zebra.checkOnline(dev)).state).toBe('unreachable');
    mockIPC((cmd) => (cmd === 'printer_ping' ? { online: false, ms: 1, reason: 'refused' } : ''));
    expect((await zebra.checkOnline(dev)).state).toBe('offline');
    const spool = { name: 'ZDesigner', uid: 'spool://ZDesigner', connection: 'spool', deviceType: 'printer', provider: 'mlz-native' } as zebra.ZebraDevice;
    expect(await zebra.checkOnline(spool)).toEqual({ state: 'unknown' });
  });
});

describe('navigateur : langages binaires', () => {
  it('EPL / DP binaire refusé par Browser Print', async () => {
    const dev = { name: 'LP2844', uid: 'usb1', connection: 'usb', deviceType: 'printer' } as zebra.ZebraDevice;
    await expect(zebra.write(dev, 'GW\xff', 1000, true)).rejects.toBeInstanceOf(zebra.BinaryNotSupported);
  });
});
