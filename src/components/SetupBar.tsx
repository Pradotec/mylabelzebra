import { OnlineDot, onlineText, useOnline } from './PrinterStatus';
import { useState } from 'react';
import { Printer, ChevronDown, Ruler, Grid3x3, Monitor, Check, Settings2, Zap, SlidersHorizontal, Layers } from 'lucide-react';
import { useStore } from '../store';
import { Dropdown, NumField, Check as Chk, ColorPicker, Seg } from './ui';
import { t } from '../i18n';
import { ROLL_PRESETS, BRAND_PRESETS, sizeLabel } from '../sizes';
import { setLabelSize, getResizeMode, setResizeMode, type ResizeMode } from '../actions';
import { BASE_DPI } from '../types';
import { inToMm, mmToIn, round } from '../util';
import { isNone } from '../render/draw';
import { RollColumnsSetting } from './PropertiesPanel';
import { isDesktop } from '../platform';
import * as zebra from '../zebra';
import { defaultPrinterName, selectZebra, quickPrint, quickPrefs, setQuickPrefs, quickOnlyCurrent, quickCount, hasBatch, type QuickScope } from '../quickPrint';

/** Imprimantes Zebra connues tout de suite (réseau, dernière choisie), sans attendre la détection */
function knownZebras(): zebra.ZebraDevice[] {
  const all = [...(zebra.lastPrinter() ? [zebra.lastPrinter()!] : []), ...zebra.networkPrinters().map(zebra.networkDevice)];
  return all.filter((d, i) => all.findIndex((x) => x.uid === d.uid) === i);
}

/** Imprimante par défaut : celle qu'utilisent le bouton « Imprimer » et Ctrl+P */
export function PrinterChip({ compact }: { compact?: boolean }) {
  const st = useStore();
  const [open, setOpen] = useState(false);
  const [devs, setDevs] = useState<zebra.ZebraDevice[]>(knownZebras);
  const [searching, setSearching] = useState(false);
  const cur = st.printer === 'zebra' ? zebra.lastPrinter() : null;
  const name = defaultPrinterName();
  // imprimante par défaut : vérifiée toutes les minutes ; liste : à l'ouverture du menu
  useOnline(cur ? [cur] : [], 60000);
  useOnline(devs, 20000, open);
  const onOpen = (o: boolean) => {
    setOpen(o);
    if (!o) return;
    setDevs(knownZebras());
    setSearching(true);
    zebra
      .listPrinters()
      .then((found) => setDevs((prev) => [...prev, ...found].filter((d, i, a) => a.findIndex((x) => x.uid === d.uid) === i)))
      .catch(() => {})
      .finally(() => setSearching(false));
  };
  return (
    <Dropdown
      open={open}
      onOpenChange={onOpen}
      style={{ minWidth: 260 }}
      button={(_, toggle) => (
        <button className="chip-btn" onClick={toggle} aria-label={t('Imprimante par défaut')} title={name ? t('Imprimante par défaut : {p}', { p: name }) + (cur ? ' — ' + onlineText(cur).text : '') : t('Choisir une imprimante')}>
          {st.printer === 'computer' ? <Monitor size={16} /> : <Printer size={16} />}
          {cur && <OnlineDot dev={cur} />}
          <span className={'chip-name ' + (compact ? 'sb-hide' : 'hide-sm')}>{name ?? t('Choisir une imprimante')}</span>
          <ChevronDown size={14} />
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="mt">{t('Imprimante par défaut')}</div>
          <button
            className={'mi' + (st.printer === 'computer' ? ' on' : '')}
            onClick={() => {
              st.set('printer', 'computer');
              close();
            }}
          >
            <Monitor size={16} /> {t('Cet ordinateur')}
            {st.printer === 'computer' && <Check size={15} className="k" />}
          </button>
          {devs.map((d) => (
            <button
              key={d.uid}
              className={'mi' + (cur?.uid === d.uid ? ' on' : '')}
              onClick={() => {
                selectZebra(d);
                close();
              }}
            >
              <Printer size={16} /> {d.name} <OnlineDot dev={d} />
              {cur?.uid === d.uid && <Check size={15} className="k" />}
            </button>
          ))}
          {searching && <div className="hint" style={{ padding: '4px 10px' }}>{t('Recherche des imprimantes Zebra…')}</div>}
          <hr />
          <button
            className="mi"
            onClick={() => {
              close();
              st.set('modal', 'zebra');
            }}
          >
            <Settings2 size={16} /> {isDesktop() ? t('Ajouter / régler une imprimante Zebra…') : t('Réglages Zebra / Browser Print…')}
          </button>
        </>
      )}
    </Dropdown>
  );
}

/** Taille, résolution et forme de l'étiquette */
export function SizeChip() {
  const st = useStore();
  const { doc } = st;
  const [unit, setUnit] = useState<'in' | 'mm'>(st.grid.unit);
  const [brand, setBrand] = useState<string>('Rouleaux');
  const [resizeMode, setRM] = useState<ResizeMode>(getResizeMode);
  const dots = (w: number, h: number) => `${Math.round(w * doc.dpi)}×${Math.round(h * doc.dpi)}`;
  const conv = (v: number) => (unit === 'mm' ? round(inToMm(v), 1) : round(v, 3));
  const back = (v: number) => (unit === 'mm' ? mmToIn(v) : v);
  const isCur = (w: number, h: number) => Math.abs(w - doc.widthIn) < 0.005 && Math.abs(h - doc.heightIn) < 0.005;
  return (
    <Dropdown
      align="center"
      style={{ width: 340 }}
      button={(_, toggle) => (
        <button className="chip-btn" onClick={toggle} aria-label={t('Taille de l’étiquette')}>
          <Ruler size={16} /> {sizeLabel(doc.widthIn, doc.heightIn)}
          {doc.round && <span className="hide-sm">{t('rond')}</span>}
          <ChevronDown size={14} />
        </button>
      )}
    >
      {(close) => (
        <div style={{ padding: 6 }}>
          <div className="tags">
            {['Rouleaux', ...BRAND_PRESETS.map((b) => b.brand)].map((b) => (
              <button key={b} className={'tag' + (brand === b ? ' on' : '')} onClick={() => setBrand(b)}>
                {b === 'Rouleaux' ? t('Rouleaux') : t(b)}
              </button>
            ))}
          </div>
          <div style={{ maxHeight: 260, overflow: 'auto', marginBottom: 8 }}>
            {(brand === 'Rouleaux' ? ROLL_PRESETS : BRAND_PRESETS.find((b) => b.brand === brand)!.sizes).map((p, i) => (
              <button
                key={i}
                className={'mi' + (isCur(p.w, p.h) ? ' on' : '')}
                onClick={() => {
                  setLabelSize(p.w, p.h, !!p.round);
                  close();
                }}
              >
                {p.label ? t(p.label) : sizeLabel(p.w, p.h)}
                <span className="k">
                  {p.label ? sizeLabel(p.w, p.h) + ' · ' : ''}
                  {dots(p.w, p.h)} pts
                </span>
              </button>
            ))}
          </div>
          <div className="sec">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="sec-t" style={{ margin: 0 }}>
                {t('Taille personnalisée')}
              </span>
              <Seg value={unit} onChange={setUnit} options={[{ v: 'in', label: 'in' }, { v: 'mm', label: 'mm' }]} />
            </div>
            <div className="grid2">
              <NumField label={t('Largeur')} suffix={unit} value={conv(doc.widthIn)} step={unit === 'mm' ? 1 : 0.1} min={unit === 'mm' ? 6 : 0.25} onChange={(v) => setLabelSize(back(v), doc.heightIn, doc.round)} />
              <NumField label={t('Hauteur')} suffix={unit} value={conv(doc.heightIn)} step={unit === 'mm' ? 1 : 0.1} min={unit === 'mm' ? 6 : 0.25} onChange={(v) => setLabelSize(doc.widthIn, back(v), doc.round)} />
            </div>
            <div className="row">
              <span style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>{t('Résolution')}</span>
              <Seg
                value={String(doc.dpi)}
                onChange={(v) => st.setDoc((d) => void (d.dpi = +v))}
                options={[
                  { v: '203', label: '203 dpi' },
                  { v: '300', label: '300 dpi' },
                  { v: '600', label: '600 dpi' },
                ]}
              />
            </div>
            <div className="row">
              <span style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>{t('Contenu')}</span>
              <Seg
                value={resizeMode}
                onChange={(v) => {
                  setResizeMode(v as ResizeMode);
                  setRM(v as ResizeMode);
                }}
                options={[
                  { v: 'scale', label: t('Adapter à la taille') },
                  { v: 'keep', label: t('Garder la taille') },
                ]}
              />
            </div>
            <Chk checked={!!doc.round} onChange={(v) => st.setDoc((d) => void (d.round = v))}>
              {t('Étiquette ronde')}
            </Chk>
            <div className="hint">
              {t('{w} × {h} points à {dpi} dpi', { w: Math.round(doc.widthIn * doc.dpi), h: Math.round(doc.heightIn * doc.dpi), dpi: doc.dpi })}
            </div>
          </div>
          <RollColumnsSetting preview={false} />
        </div>
      )}
    </Dropdown>
  );
}

/** Grille, règles, repères et couleur de fond */
export function GridButton() {
  const grid = useStore((s) => s.grid);
  return (
    <Dropdown
      align="center"
      style={{ width: 270, padding: 12 }}
      button={(open, toggle) => (
        <button className={'icon-btn flat' + (grid.show || open ? ' on' : '')} onClick={toggle} aria-label={t('Grille et fond')} title={t('Grille, règles et fond')}>
          <Grid3x3 size={18} />
        </button>
      )}
    >
      <GridSettings />
    </Dropdown>
  );
}

/** Grille, repères, règles et couleur de fond */
export function GridSettings() {
  const st = useStore();
  const { doc, grid } = st;
  return (
    <>
    <div className="sec-t">{t('Grille et repères')}</div>
    <Chk checked={grid.show} onChange={(v) => st.setGrid({ show: v })}>
      {t('Afficher la grille')}
    </Chk>
    <Chk checked={grid.snap} onChange={(v) => st.setGrid({ snap: v })}>
      {t('Aimanter à la grille')}
    </Chk>
    <div className="row">
      <span style={{ fontSize: 12.5, flex: 1 }}>{t('Pas de la grille')}</span>
      <div style={{ width: 110 }}>
        <NumField
          value={grid.unit === 'mm' ? round((grid.size / BASE_DPI) * 25.4, 2) : round(grid.size / BASE_DPI, 3)}
          suffix={grid.unit}
          step={grid.unit === 'mm' ? 0.5 : 0.05}
          min={0.01}
          decimals={3}
          onChange={(v) => st.setGrid({ size: grid.unit === 'mm' ? (v / 25.4) * BASE_DPI : v * BASE_DPI })}
        />
      </div>
    </div>
    <Chk checked={grid.objects} onChange={(v) => st.setGrid({ objects: v })}>
      {t('Repères intelligents (bords et centres)')}
    </Chk>
    <Chk checked={grid.rulers} onChange={(v) => st.setGrid({ rulers: v })}>
      {t('Afficher les règles')}
    </Chk>
    <div className="row">
      <span style={{ fontSize: 12.5, flex: 1 }}>{t('Unité')}</span>
      <Seg value={grid.unit} onChange={(v) => st.setGrid({ unit: v })} options={[{ v: 'mm', label: 'mm' }, { v: 'in', label: 'in' }]} />
    </div>
    <div className="hint">{t('Tirez depuis une règle pour créer un repère ; ramenez-le sur la règle pour le supprimer.')}</div>
    {(doc.guides.x.length > 0 || doc.guides.y.length > 0) && (
      <button className="btn sm block" onClick={() => st.setDoc((d) => void (d.guides = { x: [], y: [] }))}>
        {t('Effacer les repères ({n})', { n: doc.guides.x.length + doc.guides.y.length })}
      </button>
    )}
    <div className="sec">
      <ColorPicker label={t('Couleur de fond')} value={doc.background} onChange={(c) => st.setDoc((d) => void (d.background = isNone(c) ? '#ffffff' : c), 'bg')} />
    </div>
    </>
  );
}

/**
 * Bouton « Imprimer » : un clic imprime tout de suite sur l'imprimante par défaut
 * (impression rapide) ; la flèche donne les autres choix et la fenêtre complète.
 */
export function PrintButton() {
  const st = useStore();
  const [busy, setBusy] = useState(false);
  const p = quickPrefs();
  void st.quickRev; // relit les préférences quand elles changent
  const name = defaultPrinterName();
  const only = quickOnlyCurrent(st.doc, st.previewRow, p);
  const n = quickCount(st.doc, st.previewRow, only);
  const batch = hasBatch(st.doc, st.previewRow);
  const quick = p.enabled && !!name;
  const go = async (scope?: 'current' | 'all') => {
    setBusy(true);
    try {
      await quickPrint(scope);
    } finally {
      setBusy(false);
    }
  };
  const title = quick ? t('Imprimer {n} étiquette(s) sur {p} (Ctrl+P)', { n, p: name }) : t('Ouvrir la fenêtre d’impression (Ctrl+P)');
  return (
    <div className="split-btn" style={{ marginLeft: 4 }}>
      <button className="btn accent" style={{ boxShadow: 'none' }} disabled={busy} onClick={() => go()} aria-label={t('Imprimer')} title={title}>
        {quick ? <Zap size={16} /> : <Printer size={17} />} {t('Imprimer')}
        {quick && n > 1 && <span className="split-n">{n}</span>}
      </button>
      <Dropdown
        align="right"
        style={{ minWidth: 290 }}
        button={(open, toggle) => (
          <button className={'btn accent split-caret' + (open ? ' on' : '')} style={{ boxShadow: 'none' }} onClick={toggle} aria-expanded={open} aria-label={t('Options d’impression')} title={t('Options d’impression')}>
            <ChevronDown size={15} />
          </button>
        )}
      >
        {(close) => (
          <>
            <div className="mt">{name ? t('Sur : {p}', { p: name }) : t('Aucune imprimante par défaut')}</div>
            <button className="mi" disabled={busy} onClick={() => (close(), go('current'))}>
              <Printer size={16} /> {t('Imprimer l’étiquette affichée')}
              {(st.doc.copies || 1) > 1 && <span className="k">×{st.doc.copies}</span>}
            </button>
            {batch && (
              <button className="mi" disabled={busy} onClick={() => (close(), go('all'))}>
                <Layers size={16} /> {t('Imprimer tout le lot')}
                <span className="k">{quickCount(st.doc, st.previewRow, false)}</span>
              </button>
            )}
            <button className="mi" onClick={() => (close(), st.set('modal', 'print'))}>
              <SlidersHorizontal size={16} /> {t('Toutes les options…')}
              <span className="k">Ctrl+Maj+P</span>
            </button>
            <hr />
            <div className="mt">{t('Le bouton « Imprimer » et Ctrl+P')}</div>
            <QuickPrintSettings />
          </>
        )}
      </Dropdown>
    </div>
  );
}

/** Réglages de l'impression rapide (menu du bouton et fenêtre d'impression) */
export function QuickPrintSettings() {
  const st = useStore();
  void st.quickRev;
  const p = quickPrefs();
  return (
    <div style={{ padding: '2px 10px 8px', display: 'grid', gap: 8 }}>
      <Chk checked={p.enabled} onChange={(v) => setQuickPrefs({ enabled: v })}>
        {t('Imprimer directement, sans ouvrir la fenêtre')}
      </Chk>
      {p.enabled && (
        <Seg<QuickScope>
          value={p.scope}
          onChange={(v) => setQuickPrefs({ scope: v })}
          options={[
            { v: 'auto', label: t('Auto'), title: t('Tout le lot s’il y en a un, sinon l’étiquette affichée') },
            { v: 'current', label: t('Étiquette affichée') },
            { v: 'all', label: t('Tout le lot') },
          ]}
        />
      )}
    </div>
  );
}

/** Barre de configuration de l'interface complète */
export function SetupBar() {
  return (
    <div className="setupbar pill hide-in-preview" role="toolbar" aria-label={t('Configuration de l’étiquette')}>
      <PrinterChip />
      <span className="sep" />
      <SizeChip />
      <span className="sep" />
      <GridButton />
      <ColorSwatchButton />
      <PrintButton />
    </div>
  );
}

export function ColorSwatchButton() {
  const st = useStore();
  return (
    <div style={{ width: 40 }} title={t('Couleur de fond')} className="hide-sm">
      <Dropdown
        align="center"
        className="menu color-pop"
        button={(_, toggle) => (
          <button className="icon-btn flat" onClick={toggle} aria-label={t('Couleur de fond')}>
            <span className="swatch" style={{ background: st.doc.background }} />
          </button>
        )}
      >
        <ColorPicker value={st.doc.background} onChange={(c) => st.setDoc((d) => void (d.background = isNone(c) ? '#ffffff' : c), 'bg')} />
        <div className="hint" style={{ marginTop: 8 }}>
          {t('Les imprimantes thermiques n’impriment qu’en noir : un fond foncé est imprimé noir.')}
        </div>
      </Dropdown>
    </div>
  );
}
