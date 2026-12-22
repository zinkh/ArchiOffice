// Paramètres > Modèles : galerie des modèles de documents du cabinet, à la manière de Zoho Invoice.
// Une vignette par modèle (Modifier, définir par défaut, dupliquer, supprimer), le modèle standard
// intégré, et la carte « Nouveau modèle » qui part d'une base de la galerie.
//
// La liste n'est modifiable qu'après une lecture réussie (useLectureGarantie) : une panne de
// lecture affiche « Réessayer » au lieu d'une galerie vide sur laquelle on pourrait agir.
import { useCallback, useMemo, useState } from 'react';
import { IconCopy, IconLoader2, IconPlus, IconStar, IconStarFilled, IconTrash } from '@tabler/icons-react';
import type { AgencySettings } from '../../lib/proposalExport';
import {
  BASES_MODELE, DESCRIPTIONS_BASE_MODELE, LIBELLES_BASE_MODELE, LIBELLES_TYPE_MODELE, NOM_MODELE_STANDARD, TYPES_MODELE,
  configParDefaut, normaliserConfig, type BaseModele, type DocumentModel, type TypeModele,
} from '../../lib/documentModels';
import { themeDe } from '../../lib/documentTheme';
import {
  creerModele, definirModeleParDefaut, dupliquerModele, listerModeles, supprimerModele,
} from '../../lib/documentModelsApi';
import { useLectureGarantie } from '../../hooks/useLectureGarantie';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { DocumentModelThumbnail } from './DocumentModelThumbnail';
import { DocumentModelEditor } from './DocumentModelEditor';

const couleurAttenuee = { color: 'var(--tblr-muted)' };

interface CarteProps {
  titre: string;
  sousTitre: string;
  vignette: React.ReactNode;
  parDefaut: boolean;
  occupe: boolean;
  onModifier?: () => void;
  onDefaut: () => void;
  onDupliquer: () => void;
  onSupprimer?: () => void;
}

function CarteModele({ titre, sousTitre, vignette, parDefaut, occupe, onModifier, onDefaut, onDupliquer, onSupprimer }: CarteProps) {
  return (
    <li className="flex flex-col gap-2">
      <div className="group relative overflow-hidden" style={{ border: `1px solid ${parDefaut ? 'var(--tblr-primary)' : 'var(--tblr-border)'}`, borderRadius: 8 }}>
        {vignette}
        {parDefaut && (
          <span className="absolute top-2 left-2 px-2 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wider"
            style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)', border: '1px solid var(--tblr-primary)', borderRadius: 4 }}>Par défaut</span>
        )}
        <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 p-2 opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 transition-opacity"
          style={{ background: 'var(--tblr-surface)', borderTop: '1px solid var(--tblr-border)' }}>
          {onModifier && <button type="button" className="btn btn-primary" onClick={onModifier} disabled={occupe}>Modifier</button>}
          <button type="button" className="btn btn-ghost px-2" onClick={onDefaut} disabled={occupe || parDefaut}
            aria-label={`Définir « ${titre} » par défaut`} title="Définir par défaut">
            {parDefaut ? <IconStarFilled size={16} /> : <IconStar size={16} />}
          </button>
          <button type="button" className="btn btn-ghost px-2" onClick={onDupliquer} disabled={occupe}
            aria-label={`Dupliquer « ${titre} »`} title="Dupliquer"><IconCopy size={16} /></button>
          {onSupprimer && (
            <button type="button" className="btn btn-ghost px-2" onClick={onSupprimer} disabled={occupe}
              aria-label={`Supprimer « ${titre} »`} title="Supprimer"><IconTrash size={16} /></button>
          )}
        </div>
      </div>
      <div className="min-w-0">
        <p className="text-sm font-semibold truncate" style={{ color: 'var(--tblr-text)' }}>{titre}</p>
        <p className="text-xs truncate" style={couleurAttenuee}>{sousTitre}</p>
      </div>
    </li>
  );
}

function NouveauModele({ occupe, onCreer }: { occupe: boolean; onCreer: (base: BaseModele, nom: string) => void }) {
  const [ouvert, setOuvert] = useState(false);
  const [base, setBase] = useState<BaseModele>('classique');
  const [nom, setNom] = useState('');
  if (!ouvert) {
    return (
      <li>
        <button type="button" onClick={() => setOuvert(true)}
          className="w-full aspect-[210/297] flex flex-col items-center justify-center gap-2 p-4 text-center"
          style={{ border: '1px dashed var(--tblr-border)', borderRadius: 8, color: 'var(--tblr-muted)', background: 'var(--tblr-surface-2)' }}>
          <IconPlus size={24} />
          <span className="text-sm font-semibold" style={{ color: 'var(--tblr-text)' }}>Nouveau modèle</span>
          <span className="text-xs">Partez d’une base de la galerie, puis réglez le titre, les colonnes, les blocs et les textes.</span>
        </button>
      </li>
    );
  }
  return (
    <li className="p-3 space-y-3" style={{ border: '1px solid var(--tblr-border)', borderRadius: 8, background: 'var(--tblr-surface)' }}>
      <p className="text-sm font-semibold" style={{ color: 'var(--tblr-text)' }}>Nouveau modèle</p>
      <fieldset className="space-y-2">
        <legend className="text-[0.6875rem] font-semibold uppercase tracking-wider mb-1" style={couleurAttenuee}>Base</legend>
        {BASES_MODELE.map(b => (
          <label key={b} className="flex items-start gap-2 text-sm cursor-pointer" style={{ color: 'var(--tblr-text)' }}>
            <input type="radio" name="base-modele" className="mt-1" checked={base === b} onChange={() => setBase(b)} />
            <span><span className="font-semibold">{LIBELLES_BASE_MODELE[b]}</span><br /><span className="text-xs" style={couleurAttenuee}>{DESCRIPTIONS_BASE_MODELE[b]}</span></span>
          </label>
        ))}
      </fieldset>
      <div>
        <label className="block text-[0.6875rem] font-semibold uppercase tracking-wider mb-1" style={couleurAttenuee} htmlFor="nouveau-modele-nom">Nom</label>
        <input id="nouveau-modele-nom" className="tblr-input w-full" value={nom} maxLength={80} placeholder={`Facture ${LIBELLES_BASE_MODELE[base].toLowerCase()}`}
          onChange={e => setNom(e.target.value)} />
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-secondary" onClick={() => setOuvert(false)}>Annuler</button>
        <button type="button" className="btn btn-primary" disabled={occupe}
          onClick={() => onCreer(base, nom.trim() || `Facture ${LIBELLES_BASE_MODELE[base].toLowerCase()}`)}>
          {occupe && <IconLoader2 size={16} className="animate-spin" />} Créer
        </button>
      </div>
    </li>
  );
}

export function DocumentModelsSettings({ settings }: { settings: AgencySettings }) {
  const [type, setType] = useState<TypeModele>('facture');
  const [modeles, setModeles] = useState<DocumentModel[]>([]);
  const [enEdition, setEnEdition] = useState<DocumentModel | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const { confirm, dialog } = useConfirmDialog();

  const lire = useCallback(() => listerModeles(), []);
  const lecture = useLectureGarantie(lire, donnees => setModeles(donnees ?? []));
  const duType = useMemo(() => modeles.filter(m => m.type === type), [modeles, type]);
  const aucunDefaut = !duType.some(m => m.est_defaut);
  const accentTheme = themeDe(settings).couleurAccent;

  const agir = async (action: () => Promise<void>) => {
    setOccupe(true);
    setErreur(null);
    try { await action(); } catch (e) { setErreur((e as { message?: string }).message || 'Action impossible.'); } finally { setOccupe(false); }
  };

  const definirDefaut = (id: string | null) => agir(async () => {
    await definirModeleParDefaut(type, id);
    setModeles(prec => prec.map(m => (m.type === type ? { ...m, est_defaut: m.id === id } : m)));
  });
  const ajouter = (m: DocumentModel) => setModeles(prec => [...prec, m]);
  const creer = (base: BaseModele, nom: string) => agir(async () => {
    const m = await creerModele({ type, base, nom });
    ajouter(m);
    setEnEdition(m);
  });
  const creerDepuisStandard = () => agir(async () => {
    ajouter(await creerModele({ type, base: 'classique', nom: `${NOM_MODELE_STANDARD} (copie)` }));
  });
  const dupliquer = (m: DocumentModel) => agir(async () => { ajouter(await dupliquerModele(m.id)); });
  const supprimer = async (m: DocumentModel) => {
    const ok = await confirm({
      title: `Supprimer le modèle « ${m.nom} » ?`,
      message: m.est_defaut
        ? 'C’est le modèle par défaut : les nouvelles factures prendront le modèle standard. Les factures qui l’utilisaient prendront le modèle par défaut.'
        : 'Les factures qui l’utilisaient prendront le modèle par défaut.',
      confirmLabel: 'Supprimer', cancelLabel: 'Annuler', tone: 'danger',
    });
    if (!ok) return;
    await agir(async () => {
      await supprimerModele(m.id);
      setModeles(prec => prec.filter(x => x.id !== m.id));
    });
  };

  if (enEdition) {
    return (
      <DocumentModelEditor
        key={enEdition.id}
        modele={enEdition}
        settings={settings}
        onFermer={() => setEnEdition(null)}
        onEnregistre={m => setModeles(prec => prec.map(x => (x.id === m.id ? m : x)))}
      />
    );
  }

  return (
    <div className="card space-y-4">
      {dialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold" style={{ color: 'var(--tblr-text)' }}>Modèles de documents</h2>
          <p className="text-xs mt-1" style={couleurAttenuee}>
            Le modèle par défaut s’applique aux nouveaux documents ; chaque facture peut en choisir un autre. L’en-tête, le logo et la police
            suivent l’apparence des documents du cabinet.
          </p>
        </div>
        {TYPES_MODELE.length > 1 && (
          <div role="tablist" className="flex gap-1 p-1" style={{ background: 'var(--tblr-surface-2)', borderRadius: 8 }}>
            {TYPES_MODELE.map(t => (
              <button key={t} type="button" role="tab" aria-selected={t === type} onClick={() => setType(t)}
                className="px-3 py-1.5 text-sm font-medium" style={{ borderRadius: 4, background: t === type ? 'var(--tblr-surface)' : 'transparent', color: t === type ? 'var(--tblr-text)' : 'var(--tblr-muted)' }}>
                {LIBELLES_TYPE_MODELE[t]}
              </button>
            ))}
          </div>
        )}
      </div>

      {erreur && <p role="alert" className="text-sm" style={{ color: 'var(--tblr-danger)' }}>{erreur}</p>}

      {lecture.etat === 'chargement' && (
        <p className="flex items-center gap-2 text-sm" style={couleurAttenuee}><IconLoader2 size={16} className="animate-spin" /> Lecture des modèles…</p>
      )}
      {lecture.etat === 'erreur' && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm" style={{ color: 'var(--tblr-danger)' }}>
          <span>Les modèles n’ont pas pu être lus : {lecture.erreur?.message}</span>
          <button type="button" className="btn btn-secondary" onClick={lecture.reessayer}>Réessayer</button>
        </div>
      )}
      {lecture.pret && (
        <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          <CarteModele
            titre={NOM_MODELE_STANDARD}
            sousTitre="Intégré, non modifiable"
            vignette={<DocumentModelThumbnail config={configParDefaut(type)} accentTheme={accentTheme} />}
            parDefaut={aucunDefaut}
            occupe={occupe}
            onDefaut={() => definirDefaut(null)}
            onDupliquer={creerDepuisStandard}
          />
          {duType.map(m => (
            <CarteModele
              key={m.id}
              titre={m.nom}
              sousTitre={`Base ${LIBELLES_BASE_MODELE[m.base]}`}
              vignette={<DocumentModelThumbnail config={normaliserConfig(type, m.base, m.config)} accentTheme={accentTheme} />}
              parDefaut={m.est_defaut}
              occupe={occupe}
              onModifier={() => setEnEdition(m)}
              onDefaut={() => definirDefaut(m.id)}
              onDupliquer={() => dupliquer(m)}
              onSupprimer={() => supprimer(m)}
            />
          ))}
          <NouveauModele occupe={occupe} onCreer={creer} />
        </ul>
      )}
    </div>
  );
}
