import '../../src/index.css';
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { i18nReady } from '../../src/i18n';
import { FeeDistributionGrid } from '../../src/components/FeeDistributionGrid';

function Fixture() {
  const [data, setData] = useState({ missions: [
    { id: 'm1', name: 'Esquisse fictive', category: 'Mission base', amount: 1000, percentages: { architect: 70, structure: 30 } },
    { id: 'm2', name: 'Projet fictif', category: 'Mission base', amount: 2000, percentages: { architect: 80, structure: 20 } },
  ] });
  return <FeeDistributionGrid doc={{ fee_gross: 3000, fee_distribution: JSON.stringify(data), specialties_list: [{ id: 'structure', specialty_name: 'Structure fictive' }] }}
    contacts={[]} onChange={setData} milestones={[]} onMilestonesChange={() => {}} milestoneEntityField="proposal_id" />;
}

i18nReady.then(() => createRoot(document.getElementById('root')!).render(<Fixture />));
