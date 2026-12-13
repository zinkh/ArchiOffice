import React, { useState } from 'react';
import { IconLoader2, IconCircleCheck } from '@tabler/icons-react';
import { apiFetch } from '../../lib/api';
import {
  LIBELLES_POLICE, LIBELLES_STYLE_TABLEAU, LOGO_HAUTEUR_MAX_MM, LOGO_HAUTEUR_MIN_MM, PIED_DE_PAGE_MAX,
  THEME_PAR_DEFAUT, normaliserTheme, setActiveDocumentTheme,
  type DocumentTheme, type PoliceDocument, type StyleTableau,
} from '../../lib/documentTheme';

const FAMILLE_CSS: Record<PoliceDocument, string> = {
  sans: 'Helvetica, Arial, sans-serif',
  serif: "'Times New Roman', Times, serif",
  mono: "'Courier New', Courier, monospace",
};

const champ: React.CSSProperties = { background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' };
const etiquette = 'block text-xs font-bold uppercase tracking-wider mb-1';

/** Aperçu fidèle aux réglages : en-tête, tableau, pied de page avec « P1|2 ». Les couleurs viennent du thème choisi. */
function Apercu({ theme, agence, logoUrl }: { theme: DocumentTheme; agence: string; logoUrl?: string }) {
  const accent = theme.couleurAccent;
  const gris = '#3C3C3C';
  const enteteFond = theme.styleTableau === 'filets' ? '#FFFFFF' : theme.styleTableau === 'accent' && accent ? accent : gris;
  const enteteTexte = theme.styleTableau === 'filets' ? '#111827' : '#FFFFFF';
  const lignes = [['Mission de base', '12 400,00 €'], ['Études d’exécution', '6 200,00 €'], ['Suivi de chantier', '4 800,00 €']];
  return (
    <div className="rounded-lg p-4 text-[11px]" style={{ background: '#FFFFFF', color: '#111827', border: '1px solid var(--tblr-border)', fontFamily: FAMILLE_CSS[theme.police] }}>
      <div className="flex items-start justify-between gap-3 pb-2" style={{ borderBottom: `1px solid ${accent ?? '#D1D5DB'}` }}>
        <div className="flex items-center gap-2">
          {logoUrl && <img src={logoUrl} alt="" style={{ height: `${theme.logoHauteurMm * 2.2}px`, maxWidth: 160, objectFit: 'contain' }} />}
          <div className="font-bold" style={{ color: accent ?? '#111827' }}>{agence || 'Nom du cabinet'}</div>
        </div>
        <div className="font-bold">Proposition d’honoraires</div>
      </div>
      <table className="w-full mt-3" style={{ borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ background: enteteFond, color: enteteTexte, borderBottom: theme.styleTableau === 'filets' ? `2px solid ${accent ?? '#111827'}` : undefined }}>
            <th className="text-left p-1.5">Désignation</th><th className="text-right p-1.5">Montant HT</th>
          </tr>
        </thead>
        <tbody>
          {lignes.map(([a, b], i) => (
            <tr key={a} style={{ background: theme.styleTableau !== 'filets' && i % 2 === 1 ? '#F3F4F6' : undefined }}>
              <td className="p-1.5">{a}</td><td className="p-1.5 text-right">{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center justify-between mt-3 pt-1.5" style={{ borderTop: `1px solid ${accent ?? '#D1D5DB'}`, color: '#6B7280', fontSize: 9 }}>
        <span className="truncate">{theme.piedDePageTexte || 'Adresse · Tél · SIRET du cabinet'}</span>
        <span className="font-bold" style={{ color: '#111827' }}>P1|2</span>
      </div>
    </div>
  );
}

export function DocumentThemeCard({ value, agencyName, logoUrl }: { value: unknown; agencyName?: string; logoUrl?: string }) {
  const [theme, setTheme] = useState<DocumentTheme>(() => normaliserTheme(value));
  const [etat, setEtat] = useState<{ saving: boolean; error: string | null; success: boolean }>({ saving: false, error: null, success: false });
  const maj = (partiel: Partial<DocumentTheme>) => setTheme(prev => normaliserTheme({ ...prev, ...partiel }));

  const enregistrer = async (aEnvoyer: DocumentTheme | null) => {
    setEtat({ saving: true, error: null, success: false });
    try {
      await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify({ documentTheme: aEnvoyer }) });
      // Les prochains exports de cette session prennent le nouveau thème sans recharger la page.
      setActiveDocumentTheme(aEnvoyer);
      setEtat({ saving: false, error: null, success: true });
      setTimeout(() => setEtat(prev => ({ ...prev, success: false })), 3000);
    } catch (err: any) {
      setEtat({ saving: false, error: err?.message || 'Erreur lors de la sauvegarde.', success: false });
    }
  };

  const reinitialiser = () => { setTheme(THEME_PAR_DEFAUT); void enregistrer(null); };

  return (
    <div className="rounded-xl p-5 space-y-4" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
      <div>
        <h2 className="text-sm font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>Apparence des documents</h2>
        <p className="text-xs mt-1" style={{ color: 'var(--tblr-muted)' }}>
          S’applique aux PDF, classeurs Excel et documents Word du cabinet. Par défaut : charte sobre en noir, blanc et nuances de gris.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="space-y-3">
          <div>
            <label className={etiquette} style={{ color: 'var(--tblr-muted)' }} htmlFor="theme-police">Police</label>
            <select id="theme-police" className="p-2 rounded-lg text-sm w-full" style={champ} value={theme.police}
              onChange={e => maj({ police: e.target.value as PoliceDocument })}>
              {(Object.keys(LIBELLES_POLICE) as PoliceDocument[]).map(k => <option key={k} value={k}>{LIBELLES_POLICE[k]}</option>)}
            </select>
          </div>
          <div>
            <label className={etiquette} style={{ color: 'var(--tblr-muted)' }} htmlFor="theme-tableau">Style des tableaux</label>
            <select id="theme-tableau" className="p-2 rounded-lg text-sm w-full" style={champ} value={theme.styleTableau}
              onChange={e => maj({ styleTableau: e.target.value as StyleTableau })}>
              {(Object.keys(LIBELLES_STYLE_TABLEAU) as StyleTableau[]).map(k => <option key={k} value={k}>{LIBELLES_STYLE_TABLEAU[k]}</option>)}
            </select>
          </div>
          <div>
            <label className={etiquette} style={{ color: 'var(--tblr-muted)' }} htmlFor="theme-accent">Couleur d’accent</label>
            <div className="flex items-center gap-2">
              <input id="theme-accent" type="color" className="h-9 w-12 rounded cursor-pointer p-0.5" style={champ}
                value={theme.couleurAccent ?? '#3C3C3C'} onChange={e => maj({ couleurAccent: e.target.value })} />
              <span className="text-xs font-mono" style={{ color: 'var(--tblr-muted)' }}>{theme.couleurAccent ?? 'Aucune (gris)'}</span>
              {theme.couleurAccent && (
                <button type="button" className="text-xs underline" style={{ color: 'var(--tblr-muted)' }} onClick={() => maj({ couleurAccent: null })}>
                  Revenir au gris
                </button>
              )}
            </div>
          </div>
          <div>
            <label className={etiquette} style={{ color: 'var(--tblr-muted)' }} htmlFor="theme-logo">Hauteur du logo : {theme.logoHauteurMm} mm</label>
            <input id="theme-logo" type="range" className="w-full" min={LOGO_HAUTEUR_MIN_MM} max={LOGO_HAUTEUR_MAX_MM} step={1}
              value={theme.logoHauteurMm} onChange={e => maj({ logoHauteurMm: Number(e.target.value) })} />
          </div>
          <div>
            <label className={etiquette} style={{ color: 'var(--tblr-muted)' }} htmlFor="theme-pied">Texte du pied de page</label>
            <input id="theme-pied" className="p-2 rounded-lg text-sm w-full" style={champ} maxLength={PIED_DE_PAGE_MAX}
              placeholder="Vide : adresse, téléphone, SIRET du cabinet" value={theme.piedDePageTexte}
              onChange={e => setTheme(prev => ({ ...prev, piedDePageTexte: e.target.value }))}
              onBlur={() => maj({})} />
            <p className="text-[11px] mt-1" style={{ color: 'var(--tblr-muted)' }}>La pagination « P1|2 » reste toujours en bas à droite.</p>
          </div>
        </div>
        <div>
          <div className={etiquette} style={{ color: 'var(--tblr-muted)' }}>Aperçu</div>
          <Apercu theme={theme} agence={agencyName ?? ''} logoUrl={logoUrl} />
        </div>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" disabled={etat.saving} onClick={() => void enregistrer(theme)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors disabled:opacity-60"
          style={{ background: etat.success ? 'var(--tblr-success)' : 'var(--tblr-primary)', color: '#fff' }}>
          {etat.saving ? <IconLoader2 size={13} className="animate-spin" /> : etat.success ? <IconCircleCheck size={13} /> : null}
          {etat.saving ? 'Enregistrement...' : etat.success ? 'Enregistré' : 'Enregistrer'}
        </button>
        <button type="button" disabled={etat.saving} onClick={reinitialiser}
          className="px-3 py-1.5 rounded-lg text-xs font-medium disabled:opacity-60"
          style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}>
          Rétablir la charte sobre
        </button>
        {etat.error && <span className="text-xs font-medium" style={{ color: 'var(--tblr-danger)' }}>{etat.error}</span>}
      </div>
    </div>
  );
}
