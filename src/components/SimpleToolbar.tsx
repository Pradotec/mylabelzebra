/**
 * Interface simple : tout est dans deux barres d'outils en haut de l'écran.
 *
 * - ligne 1 : menu, enregistrer, annuler, insertion, modèles, données, calques,
 *   imprimante, taille, Imprimer ;
 * - ligne 2 : nom du document, réglages rapides de la sélection (contenu, police,
 *   taille, gras…, disposition), bouton « Propriétés », vue (grille, aperçus, zoom).
 *
 * Les panneaux (codes-barres, formes, données, propriétés…) ne s'ouvrent qu'à la
 * demande, sous la barre : à gauche les outils, à droite les propriétés.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Menu,
  Save,
  FolderOpen,
  Undo2,
  Redo2,
  Type,
  Barcode,
  QrCode,
  Image as ImageIcon,
  Shapes,
  Table2,
  LayoutTemplate,
  Database,
  Hash,
  CalendarDays,
  Layers,
  Plus,
  Bold,
  Italic,
  AlignLeft,
  AlignCenter,
  AlignRight,
  CopyPlus,
  Trash2,
  RotateCw,
  Lock,
  Unlock,
  Group,
  Ungroup,
  SlidersHorizontal,
  AlignCenterVertical,
  ScanLine,
  Eye,
  EyeOff,
  Contrast,
  Hand,
  Check,
  Truck,
} from 'lucide-react';
import { useStore, type LeftPanel, type RightPanel } from '../store';
import type { LabelElement, Symbology, TextEl } from '../types';
import { Dropdown, NumField } from './ui';
import { t } from '../i18n';
import { addText, addImageFile, newLabel, saveCurrent } from '../actions';
import { pickFile } from '../util';
import { FONTS, symbologyPatch } from '../elements';
import { SYMBOLOGIES, encodeBarcode } from '../render/codes';
import { useQueue } from '../printQueue';
import { PrintQueuePanel } from './PrintQueuePanel';
import { StationMode } from './StationMode';
import { Logo, OptionsMenu, QueueButton } from './TopBar';
import { PrinterChip, SizeChip, GridSettings, PrintButton } from './SetupBar';
import { ZoomControls } from './ZoomControls';
import { openCarrierDialog } from './CarrierDialog';
import { AlignTools, alignEls } from './PropertiesPanel';

/** Ouvre un panneau d'outils (à gauche) en refermant le panneau de données, et inversement */
function openLeft(p: LeftPanel) {
  const st = useStore.getState();
  useStore.setState({ leftPanel: st.leftPanel === p ? null : p, rightPanel: null });
}
function openRight(p: RightPanel) {
  const st = useStore.getState();
  useStore.setState({ rightPanel: st.rightPanel === p ? null : p, leftPanel: null });
}

/** Bouton de barre d'outils : icône + libellé court */
function Tb({ icon, label, on, onClick, title }: { icon: React.ReactNode; label: string; on?: boolean; onClick: () => void; title?: string }) {
  return (
    <button className={'tb' + (on ? ' on' : '')} onClick={onClick} title={title ?? label} aria-label={title ?? label} aria-pressed={on}>
      {icon}
      <span className="tb-l">{label}</span>
    </button>
  );
}

/**
 * Petit écran : un seul bouton « Ajouter » remplace les outils d'insertion, Modèles,
 * Données et Calques (masqués par la feuille de style), pour garder la barre sur peu de lignes.
 */
function AddMenu({ image }: { image: () => void }) {
  const st = useStore();
  return (
    <span className="sb-addmenu">
      <Dropdown
        style={{ minWidth: 240 }}
        button={(open, toggle) => (
          <button className={'tb' + (open ? ' on' : '')} onClick={toggle} aria-expanded={open} aria-label={t('Ajouter')} title={t('Ajouter')}>
            <Plus size={18} />
            <span className="tb-l">{t('Ajouter')}</span>
          </button>
        )}
      >
        {(close) => {
          const go = (f: () => unknown) => () => (close(), f());
          return (
            <>
              <button className="mi" onClick={go(() => addText())}>
                <Type size={16} /> {t('Texte')}
              </button>
              <button className="mi" onClick={go(() => openLeft('barcode'))}>
                <Barcode size={16} /> {t('Code-barres')}
              </button>
              <button className="mi" onClick={go(() => openLeft('qr'))}>
                <QrCode size={16} /> QR
              </button>
              <button className="mi" onClick={go(image)}>
                <ImageIcon size={16} /> {t('Image')}
              </button>
              <button className="mi" onClick={go(() => openLeft('shapes'))}>
                <Shapes size={16} /> {t('Forme')}
              </button>
              <button className="mi" onClick={go(() => openLeft('table'))}>
                <Table2 size={16} /> {t('Tableau')}
              </button>
              <hr />
              <button className="mi" onClick={go(() => openLeft('templates'))}>
                <LayoutTemplate size={16} /> {t('Modèles')}
              </button>
              <button className="mi" onClick={go(() => openRight('data'))}>
                <Database size={16} /> {t('Données (CSV, Excel…)')}
                {!!st.doc.data?.rows.length && <span className="k">{st.doc.data.rows.length}</span>}
              </button>
              <button className="mi" onClick={go(() => openRight('number'))}>
                <Hash size={16} /> {t('Numérotation')}
              </button>
              <button className="mi" onClick={go(() => openRight('date'))}>
                <CalendarDays size={16} /> {t('Dates')}
              </button>
              <button className="mi" onClick={go(() => openLeft('layers'))}>
                <Layers size={16} /> {t('Calques')}
              </button>
              <hr />
              <button className="mi" onClick={go(() => st.set('modal', 'zpl'))}>
                <ScanLine size={16} /> {t('Visionneuse ZPL')}
              </button>
              <button className="mi" onClick={go(openCarrierDialog)}>
                <Truck size={16} /> {t('Étiquettes transporteur')}
              </button>
            </>
          );
        }}
      </Dropdown>
    </span>
  );
}

export function SimpleToolbar() {
  const st = useStore();
  const [queueOpen, setQueueOpen] = useState(false);
  const [station, setStation] = useState(false);
  const nRows = st.doc.data?.rows.length ?? 0;
  // un travail se met en pause sur un problème d'imprimante : la file s'ouvre (comme l'interface complète)
  const problemId = useQueue((s) => s.items.find((i) => i.status === 'paused' && i.problem)?.id);
  const lastProblem = useRef<string | undefined>();
  useEffect(() => {
    if (problemId && problemId !== lastProblem.current && !station) setQueueOpen(true);
    lastProblem.current = problemId;
  }, [problemId, station]);
  const image = async () => {
    const f = await pickFile('image/png,image/jpeg,image/gif,image/svg+xml,image/webp,image/bmp');
    if (f) addImageFile(f);
  };
  const dataOn = st.rightPanel !== null;
  // hauteur réelle des barres (elles passent à la ligne sur écran étroit) : zone libre de
  // l'éditeur et position des panneaux
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const apply = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      document.documentElement.style.setProperty('--sb-h', h + 'px');
      if (useStore.getState().barH !== h) useStore.setState({ barH: h });
    };
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    apply();
    return () => ro.disconnect();
  }, []);

  return (
    <header ref={ref} className="simplebar" role="toolbar" aria-label={t('Barre d’outils')}>
      <div className="sb-row hide-in-preview">
        <span className="sb-logo" title="MyLabelZebra">
          <Logo size={26} />
        </span>
        <OptionsMenu
          onQueue={() => setQueueOpen(true)}
          onStation={() => setStation(true)}
          extra={(go) => (
            <>
              <button className="mi" onClick={go(newLabel)}>
                <Plus size={16} /> {t('Nouvelle étiquette')}
              </button>
              <button className="mi" onClick={go(saveCurrent)}>
                <Save size={16} /> {t('Enregistrer')}
              </button>
              <hr />
            </>
          )}
          button={(open, toggle) => (
            <button className={'tb' + (open ? ' on' : '')} onClick={toggle} aria-expanded={open} aria-label={t('Menu')} title={t('Menu')}>
              <Menu size={18} />
              <span className="tb-l">{t('Menu')}</span>
            </button>
          )}
        />
        <button className="tb icon" onClick={() => st.set('modal', 'saved')} title={t('Mes étiquettes')} aria-label={t('Mes étiquettes')}>
          <FolderOpen size={18} />
        </button>
        <button className="tb icon" onClick={saveCurrent} title={t('Enregistrer (Ctrl+S)')} aria-label={t('Enregistrer')} style={{ position: 'relative' }}>
          <Save size={18} />
          {st.dirty && <span className="status-dot sb-dot" title={t('Modifications non enregistrées')} />}
        </button>
        <button className="tb icon" disabled={!st.past.length} onClick={st.undo} title={t('Annuler (Ctrl+Z)')} aria-label={t('Annuler')}>
          <Undo2 size={18} />
        </button>
        <button className="tb icon" disabled={!st.future.length} onClick={st.redo} title={t('Rétablir (Ctrl+Y)')} aria-label={t('Rétablir')}>
          <Redo2 size={18} />
        </button>
        <span className="sb-sep" />
        <AddMenu image={image} />
        <span className="sb-tools">
        <Tb icon={<Type size={18} />} label={t('Texte')} onClick={() => addText()} title={t('Ajouter un texte')} />
        <Tb icon={<Barcode size={18} />} label={t('Code-barres')} on={st.leftPanel === 'barcode'} onClick={() => openLeft('barcode')} title={t('Ajouter un code-barres')} />
        <Tb icon={<QrCode size={18} />} label="QR" on={st.leftPanel === 'qr'} onClick={() => openLeft('qr')} title={t('Ajouter un QR code')} />
        <Tb icon={<ImageIcon size={18} />} label={t('Image')} onClick={image} title={t('Ajouter une image')} />
        <Tb icon={<Shapes size={18} />} label={t('Forme')} on={st.leftPanel === 'shapes'} onClick={() => openLeft('shapes')} title={t('Ajouter une forme')} />
        <Tb icon={<Table2 size={18} />} label={t('Tableau')} on={st.leftPanel === 'table'} onClick={() => openLeft('table')} title={t('Ajouter un tableau')} />
        <span className="sb-sep" />
        <Tb icon={<LayoutTemplate size={18} />} label={t('Modèles')} on={st.leftPanel === 'templates'} onClick={() => openLeft('templates')} />
        <Dropdown
          button={(open, toggle) => (
            <button className={'tb' + (open || dataOn ? ' on' : '')} onClick={toggle} aria-expanded={open} aria-label={t('Données')} title={t('Données, numérotation, dates')}>
              <Database size={18} />
              <span className="tb-l">{t('Données')}</span>
              {nRows > 0 && <span className="badge">{nRows}</span>}
            </button>
          )}
        >
          {(close) => {
            const go = (p: RightPanel) => () => (close(), openRight(p));
            return (
              <>
                <button className={'mi' + (st.rightPanel === 'data' ? ' on' : '')} onClick={go('data')}>
                  <Database size={16} /> {t('Données (CSV, Excel…)')}
                  {nRows > 0 && <span className="k">{nRows}</span>}
                </button>
                <button className={'mi' + (st.rightPanel === 'number' ? ' on' : '')} onClick={go('number')}>
                  <Hash size={16} /> {t('Numérotation')}
                </button>
                <button className={'mi' + (st.rightPanel === 'date' ? ' on' : '')} onClick={go('date')}>
                  <CalendarDays size={16} /> {t('Dates')}
                </button>
                <hr />
                <button className="mi" onClick={() => (close(), st.set('modal', 'zpl'))}>
                  <ScanLine size={16} /> {t('Visionneuse ZPL')}
                </button>
                <button className="mi" onClick={() => (close(), openCarrierDialog())} title={t('Étiquettes transporteur (ZPL, PDF, images)')}>
                  <Truck size={16} /> {t('Étiquettes transporteur')}
                </button>
              </>
            );
          }}
        </Dropdown>
        <Tb icon={<Layers size={18} />} label={t('Calques')} on={st.leftPanel === 'layers'} onClick={() => openLeft('layers')} />
        </span>
        <span className="spacer" />
        <PrinterChip compact />
        <SizeChip />
        <PrintButton />
        <QueueButton open={queueOpen} onClick={() => setQueueOpen((o) => !o)} />
      </div>
      <div className="sb-row sb-row2">
        <input
          className="sb-name hide-in-preview"
          aria-label={t('Nom du document')}
          placeholder={t('Étiquette sans titre')}
          value={st.doc.name}
          onChange={(e) => st.setDoc((d) => void (d.name = e.target.value), 'name')}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        <span className="sb-sep hide-in-preview" />
        <SelectionTools />
        <span className="spacer" />
        <ViewMenu />
        <ZoomControls zoomOnly />
      </div>
      {queueOpen && <PrintQueuePanel onClose={() => setQueueOpen(false)} />}
      {station && <StationMode onClose={() => setStation(false)} />}
    </header>
  );
}

const upd = (id: string, p: Partial<LabelElement>, key?: string) => useStore.getState().updateEls([id], p, key);

/** Réglages rapides de la sélection ; le reste est dans le panneau « Propriétés » */
function SelectionTools() {
  const st = useStore();
  const sel = st.doc.elements.filter((e) => st.selected.includes(e.id));
  const el = sel.length === 1 ? sel[0] : undefined;
  const ids = sel.map((e) => e.id);
  const propsBtn = (
    <button className={'tb' + (st.propsOpen ? ' on' : '')} onClick={() => st.set('propsOpen', !st.propsOpen)} aria-pressed={st.propsOpen} title={t('Tous les réglages')}>
      <SlidersHorizontal size={17} />
      <span className="tb-l">{sel.length ? t('Propriétés') : t('Réglages de l’étiquette')}</span>
    </button>
  );
  if (!sel.length)
    return (
      <span className="sb-ctx hide-in-preview">
        <span className="sb-hint">{t('Cliquez sur un élément pour le modifier, ou ajoutez-en un avec la barre ci-dessus.')}</span>
        {propsBtn}
      </span>
    );
  const locked = sel.every((e) => e.locked);
  const grouped = sel.some((e) => e.groups?.length);
  return (
    <span className="sb-ctx hide-in-preview">
      {el?.type === 'text' && <TextQuick el={el} />}
      {el?.type === 'barcode' && (
        <>
          <select
            className="inp sb-sel"
            value={el.symbology}
            aria-label={t('Symbologie')}
            title={t('Symbologie')}
            onChange={(e) => {
              const s = e.target.value as Symbology;
              const sample = SYMBOLOGIES.find((x) => x.id === s)!.sample;
              const ok = encodeBarcode(el.value, s).error === undefined || /\{\{/.test(el.value);
              upd(el.id, { ...symbologyPatch(el, s), value: ok ? el.value : sample });
            }}
          >
            {SYMBOLOGIES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <ValueField value={el.value} bad={encodeBarcode(el.value, el.symbology).error !== undefined && !/\{\{/.test(el.value)} label={t('Valeur du code-barres')} onChange={(v) => upd(el.id, { value: v }, 'val' + el.id)} />
        </>
      )}
      {el?.type === 'qr' && el.qrType === 'text' && <ValueField value={el.value} label={t('Contenu du QR code')} onChange={(v) => upd(el.id, { value: v }, 'val' + el.id)} />}
      {el && el.type !== 'text' && el.type !== 'barcode' && !(el.type === 'qr' && el.qrType === 'text') && <span className="sb-hint">{t('Réglages dans « Propriétés »')}</span>}
      {sel.length > 1 && <span className="sb-hint">{t('{n} éléments', { n: sel.length })}</span>}
      <span className="sb-sep" />
      <button className="tb icon" title={t('Dupliquer (Ctrl+D)')} aria-label={t('Dupliquer')} onClick={st.duplicateSelected}>
        <CopyPlus size={17} />
      </button>
      <button className="tb icon" title={t('Pivoter de 90°')} aria-label={t('Pivoter de 90°')} onClick={() => st.updateEls(ids, (e) => ({ rotation: ((e.rotation || 0) + 90) % 360 }))}>
        <RotateCw size={17} />
      </button>
      <Dropdown
        align="center"
        style={{ padding: 8 }}
        button={(open, toggle) => (
          <button className={'tb icon' + (open ? ' on' : '')} onClick={toggle} title={t('Aligner')} aria-label={t('Aligner')} aria-expanded={open}>
            <AlignCenterVertical size={17} />
          </button>
        )}
      >
        <div className="sec-t">{sel.length > 1 ? t('Aligner entre eux') : t('Aligner sur l’étiquette')}</div>
        <AlignTools onAlign={(m) => alignEls(sel, m, sel.length === 1)} />
      </Dropdown>
      <button className="tb icon" title={locked ? t('Déverrouiller') : t('Verrouiller')} aria-label={locked ? t('Déverrouiller') : t('Verrouiller')} onClick={() => st.updateEls(ids, { locked: !locked })}>
        {locked ? <Lock size={17} /> : <Unlock size={17} />}
      </button>
      {sel.length > 1 && (
        <button className="tb icon" title={t('Grouper (Ctrl+G)')} aria-label={t('Grouper')} onClick={st.groupSelected}>
          <Group size={17} />
        </button>
      )}
      {grouped && (
        <button className="tb icon" title={t('Dégrouper (Ctrl+Maj+G)')} aria-label={t('Dégrouper')} onClick={st.ungroupSelected}>
          <Ungroup size={17} />
        </button>
      )}
      <button className="tb icon danger" title={t('Supprimer (Suppr)')} aria-label={t('Supprimer')} onClick={st.removeSelected}>
        <Trash2 size={17} />
      </button>
      <span className="sb-sep" />
      {propsBtn}
    </span>
  );
}

/** Champ de contenu sur une ligne (les raccourcis clavier de l'éditeur ne s'y appliquent pas) */
function ValueField({ value, onChange, label, bad }: { value: string; onChange: (v: string) => void; label: string; bad?: boolean }) {
  return <input className={'inp sb-val' + (bad ? ' bad' : '')} value={value} aria-label={label} title={label} placeholder={label} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />;
}

function TextQuick({ el }: { el: TextEl }) {
  // texte sur plusieurs lignes : un champ d'une ligne perdrait les retours à la ligne
  const multi = el.text.includes('\n');
  return (
    <>
      {multi ? (
        <span className="sb-hint" title={el.text}>
          {t('Double-cliquez sur le texte pour le modifier')}
        </span>
      ) : (
        <ValueField value={el.text} label={t('Texte')} onChange={(v) => upd(el.id, { text: v }, 'text' + el.id)} />
      )}
      <select className="inp sb-sel" value={el.fontFamily} aria-label={t('Police')} title={t('Police')} onChange={(e) => upd(el.id, { fontFamily: e.target.value })}>
        {!FONTS.includes(el.fontFamily) && <option value={el.fontFamily}>{el.fontFamily}</option>}
        {FONTS.map((f) => (
          <option key={f} value={f} style={{ fontFamily: f }}>
            {f}
          </option>
        ))}
      </select>
      <span className="sb-num" title={t('Taille')}>
        <NumField suffix="pt" decimals={1} min={4} max={2000} value={el.fontSize} onChange={(v) => upd(el.id, { fontSize: v }, 'fs')} />
      </span>
      <button className={'tb icon' + (el.bold ? ' on' : '')} aria-pressed={el.bold} title={t('Gras')} aria-label={t('Gras')} onClick={() => upd(el.id, { bold: !el.bold })}>
        <Bold size={17} />
      </button>
      <button className={'tb icon' + (el.italic ? ' on' : '')} aria-pressed={el.italic} title={t('Italique')} aria-label={t('Italique')} onClick={() => upd(el.id, { italic: !el.italic })}>
        <Italic size={17} />
      </button>
      {(
        [
          ['left', AlignLeft, t('Gauche')],
          ['center', AlignCenter, t('Centré')],
          ['right', AlignRight, t('Droite')],
        ] as const
      ).map(([v, Icon, label]) => (
        <button key={v} className={'tb icon' + (el.align === v ? ' on' : '')} aria-pressed={el.align === v} title={label} aria-label={label} onClick={() => upd(el.id, { align: v })}>
          <Icon size={17} />
        </button>
      ))}
    </>
  );
}

/**
 * Menu « Affichage » : aperçu, aperçu thermique, outil Main, grille et fond. Reste visible
 * en mode aperçu (pour en sortir), contrairement au reste des barres.
 */
function ViewMenu() {
  const preview = useStore((s) => s.preview);
  const thermal = useStore((s) => s.thermal);
  const hand = useStore((s) => s.hand);
  const gridOn = useStore((s) => s.grid.show);
  const dpi = useStore((s) => s.doc.dpi);
  const item = (on: boolean, icon: React.ReactNode, label: string, toggle: () => void, title?: string) => (
    <button className={'mi' + (on ? ' on' : '')} onClick={toggle} title={title} aria-pressed={on}>
      {icon} {label}
      {on && <Check size={15} className="k" />}
    </button>
  );
  return (
    <Dropdown
      align="right"
      style={{ width: 290, padding: 8 }}
      button={(open, toggle) => (
        <button className={'tb' + (open || preview || thermal || hand || gridOn ? ' on' : '')} onClick={toggle} aria-expanded={open} title={t('Aperçu, grille, fond')}>
          {preview ? <EyeOff size={17} /> : <Eye size={17} />}
          <span className="tb-l">{preview ? t('Quitter l’aperçu') : t('Affichage')}</span>
        </button>
      )}
    >
      {item(preview, preview ? <EyeOff size={16} /> : <Eye size={16} />, t('Mode aperçu (masque les outils)'), () => useStore.setState({ preview: !preview, selected: [], editingTextId: null }))}
      {item(thermal, <Contrast size={16} />, t('Aperçu thermique'), () => useStore.setState({ thermal: !thermal }), t('Aperçu thermique : rendu noir et blanc tel que l’imprimante l’imprimera ({dpi} dpi)', { dpi }))}
      {item(hand, <Hand size={16} />, t('Déplacer la vue (H, ou maintenir Espace)'), () => useStore.setState({ hand: !hand }))}
      {!preview && (
        <div className="sec" style={{ padding: '10px 6px 2px' }}>
          <GridSettings />
        </div>
      )}
    </Dropdown>
  );
}
