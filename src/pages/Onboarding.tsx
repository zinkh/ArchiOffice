import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import { useTranslation } from 'react-i18next';
import {
  IconBuilding, IconPhoto, IconUser, IconUsers, IconCheck, IconArrowRight, IconArrowLeft,
  IconUpload, IconX, IconPlus, IconListNumbers, IconFileText,
} from '@tabler/icons-react';
import { ArchiOfficeLogo } from '../components/ArchiOfficeLogo';
import { getAccessToken } from '../lib/authToken';
import { apiFetch } from '../lib/api';
import type { DocumentTemplate } from '../types';
import { DEFAULT_SPRING } from '../lib/motion';

const STEP_VARIANTS = {
  enter: (dir: number) => ({ opacity: 0, x: 16 * dir }),
  center: { opacity: 1, x: 0, transition: DEFAULT_SPRING },
  exit: (dir: number) => ({ opacity: 0, x: -16 * dir, transition: { duration: 0.15, ease: [0.23, 1, 0.32, 1] as const } }),
};

const STEPS = [
  { id: 'agency', label: 'Votre cabinet', icon: IconBuilding },
  { id: 'numbering', label: 'Numérotation', icon: IconListNumbers },
  { id: 'templates', label: 'Modèles', icon: IconFileText },
  { id: 'logo', label: 'Logo', icon: IconPhoto },
  { id: 'avatar', label: 'Avatar', icon: IconUser },
  { id: 'invite', label: 'Équipe', icon: IconUsers },
];

type SystemRole = 'user' | 'pm' | 'administratif' | 'manager' | 'admin';
interface InviteRow { name: string; email: string; role: SystemRole }

async function authFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const token = await getAccessToken();
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return fetch(url, { ...init, headers });
}

export default function Onboarding() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [step, setStep] = useState(0);
  // Sens du dernier changement d'étape (1 en avançant, -1 en revenant), pour
  // que le contenu glisse dans la direction du parcours.
  const previousStep = useRef(step);
  const stepDirection = step >= previousStep.current ? 1 : -1;
  useEffect(() => { previousStep.current = step; }, [step]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Step 0 — agency / company profile
  const [agencyName, setAgencyName] = useState('');
  const [agencyAddress, setAgencyAddress] = useState('');
  const [agencyPhone, setAgencyPhone] = useState('');
  const [agencyEmail, setAgencyEmail] = useState('');
  const [agencySiret, setAgencySiret] = useState('');
  const [agencyApe, setAgencyApe] = useState('');

  // Step 1 — numbering
  const [numPrefixDevis, setNumPrefixDevis] = useState('DEVIS');
  const [numPrefixFacture, setNumPrefixFacture] = useState('FAC');
  const [numPrefixAffaire, setNumPrefixAffaire] = useState('');

  // Step 2 — default templates
  const [templates, setTemplates] = useState<DocumentTemplate[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [defaultCctpId, setDefaultCctpId] = useState('');
  const [defaultOsId, setDefaultOsId] = useState('');

  // Step 3 — logo
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const logoRef = useRef<HTMLInputElement>(null);

  // Step 4 — avatar
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const avatarRef = useRef<HTMLInputElement>(null);

  // Step 5 — invite
  const [invites, setInvites] = useState<InviteRow[]>([{ name: '', email: '', role: 'user' }]);
  const [inviteResults, setInviteResults] = useState<Record<number, 'ok' | 'err'>>({});

  // Prefill from any settings already saved, so revisiting the wizard edits
  // existing values instead of blanking them out.
  useEffect(() => {
    apiFetch<any>('/api/settings').then(s => {
      if (!s || s.error) return;
      if (s.agencyName) setAgencyName(s.agencyName);
      if (s.address) setAgencyAddress(s.address);
      if (s.phone) setAgencyPhone(s.phone);
      if (s.email) setAgencyEmail(s.email);
      if (s.siret) setAgencySiret(s.siret);
      if (s.ape) setAgencyApe(s.ape);
      if (s.numPrefixDevis) setNumPrefixDevis(s.numPrefixDevis);
      if (s.numPrefixFacture) setNumPrefixFacture(s.numPrefixFacture);
      if (s.numPrefixAffaire) setNumPrefixAffaire(s.numPrefixAffaire);
    }).catch(() => {});
  }, []);

  const loadTemplates = () => {
    setTemplatesLoading(true);
    apiFetch<DocumentTemplate[]>('/api/document_templates')
      .then(list => {
        setTemplates(list);
        const cctp = list.find(tpl => tpl.category === 'CCTP' && tpl.is_default) || list.find(tpl => tpl.category === 'CCTP');
        const os = list.find(tpl => tpl.category === 'OS' && tpl.is_default) || list.find(tpl => tpl.category === 'OS');
        if (cctp) setDefaultCctpId(cctp.id);
        if (os) setDefaultOsId(os.id);
      })
      .catch(() => {})
      .finally(() => setTemplatesLoading(false));
  };

  const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLogoFile(file);
    const reader = new FileReader();
    reader.onload = ev => setLogoPreview(ev.target?.result as string);
    reader.readAsDataURL(file);
  };

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarFile(file);
    const reader = new FileReader();
    reader.onload = ev => setAvatarPreview(ev.target?.result as string);
    reader.readAsDataURL(file);
  };

  const saveAgency = async (): Promise<boolean> => {
    if (!agencyName.trim()) { setError('Le nom du cabinet est requis.'); return false; }
    setError(null);
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          agencyName, address: agencyAddress, phone: agencyPhone, email: agencyEmail,
          siret: agencySiret, ape: agencyApe,
        }),
      });
      return true;
    } catch {
      setError('Erreur lors de la sauvegarde.');
      return false;
    }
  };

  const saveNumbering = async (): Promise<boolean> => {
    setError(null);
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          numPrefixDevis: numPrefixDevis.trim() || 'DEVIS',
          numPrefixFacture: numPrefixFacture.trim() || 'FAC',
          numPrefixAffaire: numPrefixAffaire.trim(),
        }),
      });
      return true;
    } catch {
      setError('Erreur lors de la sauvegarde.');
      return false;
    }
  };

  const saveDefaultTemplates = async (): Promise<boolean> => {
    setError(null);
    try {
      await Promise.all([
        defaultCctpId ? apiFetch(`/api/document_templates/${defaultCctpId}/set-default`, { method: 'POST' }) : Promise.resolve(),
        defaultOsId ? apiFetch(`/api/document_templates/${defaultOsId}/set-default`, { method: 'POST' }) : Promise.resolve(),
      ]);
      return true;
    } catch {
      setError('Erreur lors de la sauvegarde des modèles par défaut.');
      return false;
    }
  };

  const uploadLogo = async (): Promise<void> => {
    if (!logoFile) return;
    const fd = new FormData();
    fd.append('file', logoFile);
    await authFetch('/api/upload/logo', { method: 'POST', body: fd });
  };

  const uploadAvatar = async (): Promise<void> => {
    if (!avatarFile) return;
    const fd = new FormData();
    fd.append('file', avatarFile);
    await authFetch('/api/upload/avatar', { method: 'POST', body: fd });
  };

  const sendInvites = async () => {
    const filled = invites.filter(i => i.email.trim());
    const results: Record<number, 'ok' | 'err'> = {};
    for (let i = 0; i < filled.length; i++) {
      const inv = filled[i];
      try {
        await apiFetch('/api/team', {
          method: 'POST',
          body: JSON.stringify({ name: inv.name || inv.email.split('@')[0], email: inv.email, system_role: inv.role }),
        });
        results[i] = 'ok';
      } catch {
        results[i] = 'err';
      }
    }
    setInviteResults(results);
  };

  const next = async () => {
    setSaving(true);
    setError(null);
    try {
      if (step === 0) {
        const ok = await saveAgency();
        if (!ok) { setSaving(false); return; }
      } else if (step === 1) {
        const ok = await saveNumbering();
        if (!ok) { setSaving(false); return; }
      } else if (step === 2) {
        const ok = await saveDefaultTemplates();
        if (!ok) { setSaving(false); return; }
      } else if (step === 3) {
        await uploadLogo();
      } else if (step === 4) {
        await uploadAvatar();
      }
      const nextStep = step + 1;
      setStep(nextStep);
      if (STEPS[nextStep]?.id === 'templates') loadTemplates();
    } catch (e: any) {
      setError(e?.message || 'Une erreur est survenue.');
    } finally {
      setSaving(false);
    }
  };

  // Best-effort — a failed save here shouldn't trap the admin in the wizard;
  // the localStorage flag still lets this browser skip the redirect meanwhile.
  const markOnboardingDone = () => {
    localStorage.setItem('archioffice_onboarding_done', '1');
    apiFetch('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ onboardingCompletedAt: new Date().toISOString() }),
    }).catch(() => {});
  };

  const finish = async () => {
    setSaving(true);
    try {
      await sendInvites();
      markOnboardingDone();
      navigate('/');
    } finally {
      setSaving(false);
    }
  };

  const skip = () => {
    if (step < STEPS.length - 1) {
      const nextStep = step + 1;
      setStep(nextStep);
      if (STEPS[nextStep]?.id === 'templates') loadTemplates();
    } else {
      markOnboardingDone();
      navigate('/');
    }
  };

  const cctpTemplates = templates.filter(tpl => tpl.category === 'CCTP');
  const osTemplates = templates.filter(tpl => tpl.category === 'OS');
  const year = new Date().getFullYear();

  return (
    <div className="min-h-svh bg-zinc-50 dark:bg-[#050505] flex flex-col items-center justify-center py-12 px-4">
      <div className="w-full max-w-xl">
        {/* Header */}
        <div className="flex flex-col items-center mb-8">
          <ArchiOfficeLogo size={48} />
          <h1 className="mt-3 text-2xl font-bold text-zinc-900 dark:text-white">Bienvenue sur ArchiOffice</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">Configurons votre espace en quelques étapes</p>
        </div>

        {/* Step indicators — circles row then labels row, so connector lines align with circle centers */}
        <div className="mb-8">
          <div className="flex items-center justify-center">
            {STEPS.map((s, i) => {
              const Icon = s.icon;
              const done = i < step;
              const active = i === step;
              return (
                <React.Fragment key={s.id}>
                  <div className={`w-9 h-9 rounded-full flex items-center justify-center border-2 flex-shrink-0 transition-colors ${
                    done ? 'bg-blue-600 border-blue-600 text-white' :
                    active ? 'border-blue-600 text-blue-600 bg-white dark:bg-zinc-900' :
                    'border-zinc-300 dark:border-zinc-700 text-zinc-400 bg-white dark:bg-zinc-900'
                  } ${active ? 'opacity-100' : done ? 'opacity-80' : 'opacity-40'}`}>
                    {done ? <IconCheck size={16} /> : <Icon size={16} />}
                  </div>
                  {i < STEPS.length - 1 && (
                    <div className={`flex-1 h-0.5 max-w-[36px] transition-colors ${i < step ? 'bg-blue-600' : 'bg-zinc-200 dark:bg-zinc-700'}`} />
                  )}
                </React.Fragment>
              );
            })}
          </div>
          <div className="hidden sm:flex justify-center mt-2" style={{ gap: 0 }}>
            {STEPS.map((s, i) => {
              const done = i < step;
              const active = i === step;
              return (
                <React.Fragment key={s.id}>
                  <div className={`w-9 flex-shrink-0 flex justify-center transition-opacity ${active ? 'opacity-100' : done ? 'opacity-80' : 'opacity-40'}`}>
                    <span className="text-[0.6875rem] font-medium text-zinc-600 dark:text-zinc-400 text-center leading-tight">{s.label}</span>
                  </div>
                  {i < STEPS.length - 1 && <div className="flex-1 max-w-[36px]" />}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Card */}
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-lg p-8 min-h-[320px]">
          {/* Chaque étape glisse dans le sens du parcours : vers la gauche en
              avançant, vers la droite en revenant. `initial={false}` : la
              première étape s'affiche sans animation à l'arrivée. */}
          <AnimatePresence mode="wait" initial={false} custom={stepDirection}>
          <motion.div
            key={step}
            custom={stepDirection}
            variants={STEP_VARIANTS}
            initial="enter"
            animate="center"
            exit="exit"
          >

          {/* Step 0 — Agency / company profile */}
          {step === 0 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-bold text-zinc-900 dark:text-white">Votre cabinet</h2>
                <p className="text-sm text-zinc-500 mt-1">Ces informations apparaîtront sur vos documents.</p>
              </div>
              <div>
                <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">Nom du cabinet *</label>
                <input
                  type="text"
                  value={agencyName}
                  onChange={e => setAgencyName(e.target.value)}
                  placeholder="Dupont Architecture"
                  className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
                  autoFocus
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">Adresse</label>
                <input
                  type="text"
                  value={agencyAddress}
                  onChange={e => setAgencyAddress(e.target.value)}
                  placeholder="12 rue de la Paix, 75001 Paris"
                  className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">Téléphone</label>
                  <input
                    type="tel"
                    value={agencyPhone}
                    onChange={e => setAgencyPhone(e.target.value)}
                    placeholder="+33 1 23 45 67 89"
                    className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">Email</label>
                  <input
                    type="email"
                    value={agencyEmail}
                    onChange={e => setAgencyEmail(e.target.value)}
                    placeholder="contact@dupont-archi.fr"
                    className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">SIRET</label>
                  <input
                    type="text"
                    value={agencySiret}
                    onChange={e => setAgencySiret(e.target.value)}
                    placeholder="123 456 789 00012"
                    className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none font-mono"
                    maxLength={20}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">Code APE</label>
                  <input
                    type="text"
                    value={agencyApe}
                    onChange={e => setAgencyApe(e.target.value)}
                    placeholder="7111Z"
                    className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none font-mono"
                    maxLength={10}
                  />
                </div>
              </div>
              {error && <p className="text-sm text-red-500">{error}</p>}
            </div>
          )}

          {/* Step 1 — Numbering */}
          {step === 1 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-bold text-zinc-900 dark:text-white">Numérotation des documents</h2>
                <p className="text-sm text-zinc-500 mt-1">Choisissez un préfixe pour vos devis, factures et affaires. Le numéro généré aura la forme <span className="font-mono">PRÉFIXE-ANNÉE-NNN</span>.</p>
              </div>
              {([
                { label: 'Devis / Propositions', value: numPrefixDevis, setValue: setNumPrefixDevis, placeholder: 'DEVIS' },
                { label: 'Factures', value: numPrefixFacture, setValue: setNumPrefixFacture, placeholder: 'FAC' },
                { label: 'Affaires (projets)', value: numPrefixAffaire, setValue: setNumPrefixAffaire, placeholder: 'Laisser vide pour garder la numérotation automatique' },
              ] as const).map(({ label, value, setValue, placeholder }) => {
                const preview = value.trim() ? `${value.trim()}-${year}-001` : `${year.toString().slice(-2)}001`;
                return (
                  <div key={label} className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 items-end">
                    <div>
                      <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">{label}</label>
                      <input
                        type="text"
                        value={value}
                        onChange={e => setValue(e.target.value)}
                        placeholder={placeholder}
                        className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white text-sm font-mono focus:ring-2 focus:ring-blue-500 outline-none"
                        maxLength={20}
                      />
                    </div>
                    <div className="px-3 py-2 rounded-lg text-sm font-mono font-bold bg-zinc-50 dark:bg-zinc-800 text-blue-600 dark:text-blue-400 whitespace-nowrap">
                      {preview}
                    </div>
                  </div>
                );
              })}
              {error && <p className="text-sm text-red-500">{error}</p>}
            </div>
          )}

          {/* Step 2 — Default templates */}
          {step === 2 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-bold text-zinc-900 dark:text-white">Modèles par défaut</h2>
                <p className="text-sm text-zinc-500 mt-1">Choisissez le modèle utilisé par défaut pour vos CCTP et vos ordres de service. Vous pourrez en créer d'autres et changer d'avis à tout moment depuis Modèles de documents.</p>
              </div>
              {templatesLoading ? (
                <p className="text-sm text-zinc-400">Chargement des modèles...</p>
              ) : (
                <>
                  <div>
                    <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">CCTP par défaut</label>
                    <select
                      value={defaultCctpId}
                      onChange={e => setDefaultCctpId(e.target.value)}
                      className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                    >
                      <option value="">Aucun</option>
                      {cctpTemplates.map(tpl => <option key={tpl.id} value={tpl.id}>{tpl.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">Ordre de service (OS) par défaut</label>
                    <select
                      value={defaultOsId}
                      onChange={e => setDefaultOsId(e.target.value)}
                      className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                    >
                      <option value="">Aucun</option>
                      {osTemplates.map(tpl => <option key={tpl.id} value={tpl.id}>{tpl.name}</option>)}
                    </select>
                  </div>
                </>
              )}
              {error && <p className="text-sm text-red-500">{error}</p>}
            </div>
          )}

          {/* Step 3 — Logo */}
          {step === 3 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-bold text-zinc-900 dark:text-white">Logo de votre cabinet</h2>
                <p className="text-sm text-zinc-500 mt-1">Il apparaîtra dans l'en-tête de vos PDFs et dans la barre latérale.</p>
              </div>
              {logoPreview ? (
                <div className="border-2 border-zinc-200 dark:border-zinc-700 rounded-xl p-6 flex flex-col items-center gap-3">
                  <img src={logoPreview} alt="Aperçu logo" className="max-h-32 max-w-full object-contain rounded" />
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => logoRef.current?.click()}
                      className="text-sm text-blue-600 hover:underline"
                    >
                      Changer
                    </button>
                    <span className="text-zinc-300 dark:text-zinc-600">|</span>
                    <button
                      type="button"
                      onClick={() => { setLogoPreview(null); setLogoFile(null); }}
                      className="text-sm text-red-500 hover:underline"
                    >
                      Supprimer
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  className="border-2 border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl p-8 flex flex-col items-center justify-center gap-3 cursor-pointer hover:border-blue-400 transition-colors"
                  onClick={() => logoRef.current?.click()}
                >
                  <IconUpload size={32} className="text-zinc-400" />
                  <p className="text-sm text-zinc-500 text-center">
                    Cliquez pour sélectionner une image<br />
                    <span className="text-xs text-zinc-400">PNG, JPG, SVG — max 5 Mo</span>
                  </p>
                </div>
              )}
              <input ref={logoRef} type="file" accept="image/*" className="hidden" onChange={handleLogoChange} />
              {error && <p className="text-sm text-red-500">{error}</p>}
            </div>
          )}

          {/* Step 4 — Avatar */}
          {step === 4 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-bold text-zinc-900 dark:text-white">Votre photo de profil</h2>
                <p className="text-sm text-zinc-500 mt-1">Elle apparaîtra dans le menu et votre profil.</p>
              </div>
              <div className="flex flex-col items-center gap-4">
                <div
                  className="w-28 h-28 rounded-full border-2 border-dashed border-zinc-300 dark:border-zinc-700 flex items-center justify-center cursor-pointer overflow-hidden hover:border-blue-400 transition-colors"
                  onClick={() => avatarRef.current?.click()}
                >
                  {avatarPreview ? (
                    <img src={avatarPreview} alt="Aperçu avatar" className="w-full h-full object-cover" />
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-zinc-400">
                      <IconUser size={32} />
                      <span className="text-xs">Ajouter</span>
                    </div>
                  )}
                </div>
                {avatarPreview && (
                  <button
                    onClick={() => { setAvatarPreview(null); setAvatarFile(null); }}
                    className="text-xs text-red-500 hover:underline"
                  >
                    Supprimer
                  </button>
                )}
              </div>
              <input ref={avatarRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarChange} />
              {error && <p className="text-sm text-red-500">{error}</p>}
            </div>
          )}

          {/* Step 5 — Invite team */}
          {step === 5 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-xl font-bold text-zinc-900 dark:text-white">Inviter votre équipe</h2>
                <p className="text-sm text-zinc-500 mt-1">Les collaborateurs recevront leurs identifiants par email.</p>
              </div>
              <div className="space-y-3">
                {invites.map((inv, i) => (
                  <div key={i} className="flex flex-col sm:flex-row gap-2 sm:items-center">
                    <input
                      type="text"
                      placeholder="Prénom Nom"
                      value={inv.name}
                      onChange={e => setInvites(prev => prev.map((row, j) => j === i ? { ...row, name: e.target.value } : row))}
                      className="flex-1 min-w-0 px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                    <input
                      type="email"
                      placeholder="email@cabinet.fr"
                      value={inv.email}
                      onChange={e => setInvites(prev => prev.map((row, j) => j === i ? { ...row, email: e.target.value } : row))}
                      className="flex-1 min-w-0 px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                    <div className="flex gap-2 items-center">
                      <select
                        value={inv.role}
                        onChange={e => setInvites(prev => prev.map((row, j) => j === i ? { ...row, role: e.target.value as SystemRole } : row))}
                        className="flex-1 sm:flex-none px-2 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                      >
                        <option value="user">{t('team_role_user')}</option>
                        <option value="pm">{t('team_role_pm')}</option>
                        <option value="administratif">{t('team_role_administratif')}</option>
                        <option value="manager">{t('team_role_manager')}</option>
                        <option value="admin">{t('team_role_admin')}</option>
                      </select>
                      <div className="w-5 flex-shrink-0">
                        {inviteResults[i] === 'ok' && <IconCheck size={18} className="text-green-500" />}
                        {inviteResults[i] === 'err' && <IconX size={18} className="text-red-500" />}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <button
                onClick={() => setInvites(prev => [...prev, { name: '', email: '', role: 'user' }])}
                className="flex items-center gap-2 text-sm text-blue-600 hover:underline"
              >
                <IconPlus size={16} /> Ajouter une ligne
              </button>
            </div>
          )}
          </motion.div>
          </AnimatePresence>
        </div>

        {/* Navigation */}
        <div className="mt-6 flex items-center justify-between">
          <div>
            {step > 0 && (
              <button
                onClick={() => setStep(s => s - 1)}
                className="flex items-center gap-2 text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white transition-colors"
              >
                <IconArrowLeft size={16} /> Retour
              </button>
            )}
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={skip}
              className="text-sm text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 transition-colors"
            >
              {step < STEPS.length - 1 ? 'Passer cette étape' : 'Terminer sans inviter'}
            </button>
            {step < STEPS.length - 1 ? (
              <button
                onClick={next}
                disabled={saving}
                className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-5 py-2 rounded-lg font-medium transition-colors"
              >
                {saving ? 'Enregistrement...' : 'Continuer'} <IconArrowRight size={16} />
              </button>
            ) : (
              <button
                onClick={finish}
                disabled={saving}
                className="flex items-center gap-2 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white px-5 py-2 rounded-lg font-medium transition-colors"
              >
                {saving ? 'Envoi en cours...' : 'Terminer et accéder'} <IconCheck size={16} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
