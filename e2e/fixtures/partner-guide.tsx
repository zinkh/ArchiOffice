import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { i18nReady } from '../../src/i18n';
import { TenderPartnerGuide, PartnerDeclaration } from '../../src/components/TenderPartnerGuide';
import type { Contact, Tender, TenderPartnerSolicitation } from '../../src/types';
import '../../src/index.css';

const tender = { id: 'demo', partner_analysis: { specialties: ['Structure'], exclusivity: 'partielle', excerpt: null } } as Tender;
const contacts = ['a','b'].map(id => ({ id, company_name: 'BET ' + id.toUpperCase(), specialite: ['Structure'] } as Contact));
function Fixture() {
  const [picked, setPicked] = useState('');
  const [sol, setSol] = useState<TenderPartnerSolicitation>({
    id: 's1', tender_id: 'demo', contact_id: 'a', status: 'accepte', specialty_name: 'Structure', relance_count: 0,
  });
  return <main className="p-3">
    <TenderPartnerGuide tender={tender} contacts={contacts} members={[]} solicitations={[sol]} manual="partielle"
      onPick={(name, id) => setPicked(name + '/' + id)} />
    <output>{picked}</output>
    <PartnerDeclaration solicitation={sol} rule="partielle" onSaved={other_team => setSol({ ...sol, other_team })} />
  </main>;
}
i18nReady.then(() => createRoot(document.getElementById('root')!).render(<Fixture />));
