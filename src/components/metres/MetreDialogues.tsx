// Fenêtres de l'atelier : choisir un PDF et sa page, décrire un poste, saisir une cote ou une hauteur.
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ModalShell } from '../ui/ModalShell';
import { lireSaisie } from '../../lib/atelierMetre';
import { TEXTE_MAX } from '../../lib/metreAnnotations';
import { COULEURS_POSTES, type TypePoste } from '../../lib/metreGeometrie';
import { metresApi, type EntreePoste, type LotAffaire, type PosteMesure, type SourcePdf } from '../../lib/metresApi';
import { dimensionsPage, nombreDePages } from './pdfMetre';

const champ = 'block text-sm font-medium space-y-1';

function Pied({ onClose, valide, busy, libelle }: { onClose: () => void; valide: boolean; busy?: boolean; libelle: string }) {
  const { t } = useTranslation();
  return (
    <>
      <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>{t('metres_annuler')}</button>
      <button type="submit" form="metre-form" className="btn btn-primary" disabled={!valide || busy}>{libelle}</button>
    </>
  );
}

export function NombreDialogue({ titre, aide, libelle, onValider, onClose }: {
  titre: string; aide?: string; libelle: string; onValider: (n: number) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const [saisie, setSaisie] = useState('');
  const n = lireSaisie(saisie);
  return (
    <ModalShell title={titre} subtitle={aide} size="md" onClose={onClose} bodyClassName="p-4 sm:p-6"
      footer={<Pied onClose={onClose} valide={n !== null} libelle={t('metres_valider')} />}>
      <form id="metre-form" onSubmit={e => { e.preventDefault(); if (n !== null) onValider(n); }}>
        <label className={champ}>{libelle}
          <input className="tblr-input w-full" inputMode="decimal" autoFocus value={saisie} onChange={e => setSaisie(e.target.value)} />
        </label>
      </form>
    </ModalShell>
  );
}

export function PosteDialogue({ lots, poste, mesure, couleurProposee, onValider, onClose, busy }: {
  lots: LotAffaire[]; poste: PosteMesure | null; mesure: boolean; couleurProposee: string; busy: boolean;
  onValider: (p: EntreePoste) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const [nom, setNom] = useState(poste?.nom ?? '');
  const [type, setType] = useState<TypePoste>(poste?.type ?? 'surface');
  const [couleur, setCouleur] = useState(poste?.couleur ?? couleurProposee);
  const [hauteur, setHauteur] = useState(poste?.hauteur ? String(poste.hauteur).replace('.', ',') : '');
  const [coefficient, setCoefficient] = useState(String(poste?.coefficient ?? 1).replace('.', ','));
  const h = hauteur.trim() ? lireSaisie(hauteur) : null;
  const c = lireSaisie(coefficient);
  const [lot, setLot] = useState(poste?.lot_id ?? '');
  const valide = !!nom.trim() && c !== null && (type !== 'lineaire' || !hauteur.trim() || h !== null);
  return (
    <ModalShell title={poste ? t('metres_modifier_poste_titre') : t('metres_nouveau_poste')} size="md" onClose={onClose} busy={busy} bodyClassName="p-4 sm:p-6"
      footer={<Pied onClose={onClose} valide={valide} busy={busy} libelle={t('metres_enregistrer')} />}>
      <form id="metre-form" className="space-y-4" onSubmit={e => {
        e.preventDefault();
        if (valide) onValider({ nom: nom.trim(), type, couleur, hauteur: type === 'lineaire' ? h : null, coefficient: c!, lot_id: lot || null });
      }}>
        <label className={champ}>{t('metres_nom_poste')}
          <input className="tblr-input w-full" autoFocus maxLength={200} value={nom} onChange={e => setNom(e.target.value)} />
        </label>
        <label className={champ}>{t('metres_type')}
          <select className="tblr-input w-full" value={type} disabled={mesure} onChange={e => setType(e.target.value as TypePoste)}>
            <option value="surface">{t('metres_type_surface')}</option>
            <option value="lineaire">{t('metres_type_lineaire')}</option>
            <option value="comptage">{t('metres_type_comptage')}</option>
          </select>
        </label>
        {mesure && <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('metres_type_verrouille')}</p>}
        {type === 'lineaire' && (
          <label className={champ}>{t('metres_hauteur_mur')}
            <input className="tblr-input w-full" inputMode="decimal" value={hauteur} onChange={e => setHauteur(e.target.value)} />
          </label>
        )}
        <label className={champ}>{t('metres_coefficient')}
          <input className="tblr-input w-full" inputMode="decimal" value={coefficient} onChange={e => setCoefficient(e.target.value)} />
        </label>
        {lots.length > 0 && (
          <label className={champ}>{t('metres_lot')}
            <select className="tblr-input w-full" value={lot} onChange={e => setLot(e.target.value)}>
              <option value="">{t('metres_sans_lot')}</option>
              {lots.map(l => <option key={l.id} value={l.id}>{l.lot_number} {l.lot_title}</option>)}
            </select>
          </label>
        )}
        <fieldset>
          <legend className="text-sm font-medium mb-1">{t('metres_couleur')}</legend>
          <div className="flex flex-wrap gap-2">
            {COULEURS_POSTES.map((v, i) => (
              <button key={v} type="button" aria-label={t('metres_couleur_n', { n: i + 1 })} aria-pressed={v === couleur}
                onClick={() => setCouleur(v)} className="h-8 w-8 rounded"
                style={{ background: v, outline: v === couleur ? '2px solid var(--tblr-text)' : undefined, outlineOffset: 2 }} />
            ))}
          </div>
        </fieldset>
      </form>
    </ModalShell>
  );
}

export function PageDialogue({ projectId, busy, onValider, onClose }: {
  projectId: string; busy: boolean; onClose: () => void;
  onValider: (page: { source_type: 'plan' | 'document'; source_id: string; page_number: number; nom: string; largeur: number; hauteur: number }) => void;
}) {
  const { t } = useTranslation();
  const [sources, setSources] = useState<SourcePdf[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [choix, setChoix] = useState('');
  const [total, setTotal] = useState<number | null>(null);
  const [numero, setNumero] = useState(1);
  const source = sources?.find(s => `${s.type}:${s.id}` === choix) ?? null;

  useEffect(() => {
    let annule = false;
    metresApi.sources(projectId).then(s => { if (!annule) setSources(s); }).catch(e => { if (!annule) setErreur(e.message); });
    return () => { annule = true; };
  }, [projectId]);

  useEffect(() => {
    let annule = false;
    setTotal(null);
    setNumero(1);
    if (!source) return;
    nombreDePages(source.fileUrl).then(n => { if (!annule) { setTotal(n); setErreur(null); } })
      .catch(() => { if (!annule) setErreur(t('metres_pdf_illisible')); });
    return () => { annule = true; };
  }, [source?.fileUrl]);

  const valider = async () => {
    if (!source || !total) return;
    try {
      const dim = await dimensionsPage(source.fileUrl, numero);
      onValider({ source_type: source.type, source_id: source.id, page_number: numero, nom: total > 1 ? `${source.nom} (${numero})` : source.nom, ...dim });
    } catch {
      setErreur(t('metres_pdf_illisible'));
    }
  };

  return (
    <ModalShell title={t('metres_ajouter_page')} size="md" onClose={onClose} busy={busy} bodyClassName="p-4 sm:p-6"
      footer={<Pied onClose={onClose} valide={!!source && !!total} busy={busy} libelle={t('metres_ajouter')} />}>
      <form id="metre-form" className="space-y-4" onSubmit={e => { e.preventDefault(); void valider(); }}>
        {erreur && <p role="alert" className="text-sm" style={{ color: 'var(--tblr-danger)' }}>{erreur}</p>}
        {!sources && !erreur && <p className="text-sm">{t('metres_chargement')}</p>}
        {sources?.length === 0 && <p className="text-sm">{t('metres_aucun_pdf')}</p>}
        {!!sources?.length && (
          <label className={champ}>{t('metres_fichier')}
            <select className="tblr-input w-full" value={choix} onChange={e => setChoix(e.target.value)}>
              <option value="">{t('metres_choisir')}</option>
              {(['plan', 'document'] as const).map(type => (
                <optgroup key={type} label={t(type === 'plan' ? 'metres_plans' : 'metres_documents')}>
                  {sources.filter(s => s.type === type).map(s => <option key={s.id} value={`${type}:${s.id}`}>{s.nom}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
        )}
        {total !== null && total > 1 && (
          <label className={champ}>{t('metres_numero_page', { total })}
            <input type="number" min={1} max={total} className="tblr-input w-full" value={numero}
              onChange={e => setNumero(Math.min(total, Math.max(1, Number(e.target.value) || 1)))} />
          </label>
        )}
      </form>
    </ModalShell>
  );
}

export function TexteDialogue({ initial, obligatoire, busy, onValider, onClose }: {
  initial: string; obligatoire: boolean; busy: boolean; onValider: (texte: string) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const [texte, setTexte] = useState(initial);
  const valide = !obligatoire || !!texte.trim();
  return (
    <ModalShell title={t('metres_annot_titre')} subtitle={obligatoire ? undefined : t('metres_annot_facultatif')} size="md" onClose={onClose} busy={busy} bodyClassName="p-4 sm:p-6"
      footer={<Pied onClose={onClose} valide={valide} busy={busy} libelle={t('metres_valider')} />}>
      <form id="metre-form" onSubmit={e => { e.preventDefault(); if (valide) onValider(texte); }}>
        <label className={champ}>{t('metres_annot_texte')}
          <input className="tblr-input w-full" autoFocus maxLength={TEXTE_MAX} value={texte} onChange={e => setTexte(e.target.value)} />
        </label>
      </form>
    </ModalShell>
  );
}

export interface ChoixReperage { pages: string[]; format: 'a3' | 'a4'; nb: boolean; annotations: boolean }

export function ReperageDialogue({ pages, avecAnnotations, busy, onValider, onClose }: {
  pages: { id: string; nom: string }[]; avecAnnotations: boolean; busy: boolean; onValider: (c: ChoixReperage) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const [choisies, setChoisies] = useState(() => pages.map(p => p.id));
  const [format, setFormat] = useState<'a3' | 'a4'>('a3');
  const [nb, setNb] = useState(false);
  const [annotations, setAnnotations] = useState(true);
  const valide = choisies.length > 0;
  return (
    <ModalShell title={t('metres_reperages')} size="md" onClose={onClose} busy={busy} bodyClassName="p-4 sm:p-6"
      footer={<Pied onClose={onClose} valide={valide} busy={busy} libelle={t(busy ? 'metres_reperages_encours' : 'metres_reperages_generer')} />}>
      <form id="metre-form" className="space-y-4" onSubmit={e => { e.preventDefault(); if (valide) onValider({ pages: choisies, format, nb, annotations }); }}>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium mb-1">{t('metres_pages')}</legend>
          {pages.map(p => (
            <label key={p.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={choisies.includes(p.id)}
                onChange={e => setChoisies(v => (e.target.checked ? [...v, p.id] : v.filter(id => id !== p.id)))} />
              {p.nom}
            </label>
          ))}
        </fieldset>
        <label className={champ}>{t('metres_reperages_format')}
          <select className="tblr-input w-full" value={format} onChange={e => setFormat(e.target.value as 'a3' | 'a4')}>
            <option value="a3">A3</option>
            <option value="a4">A4</option>
          </select>
        </label>
        <label className={champ}>{t('metres_reperages_rendu')}
          <select className="tblr-input w-full" value={nb ? 'nb' : 'couleur'} onChange={e => setNb(e.target.value === 'nb')}>
            <option value="couleur">{t('metres_reperages_couleur')}</option>
            <option value="nb">{t('metres_reperages_nb')}</option>
          </select>
        </label>
        {avecAnnotations && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={annotations} onChange={e => setAnnotations(e.target.checked)} />
            {t('metres_reperages_annotations')}
          </label>
        )}
      </form>
    </ModalShell>
  );
}
