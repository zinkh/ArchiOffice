import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { i18nReady } from '../../src/i18n';
import { ActivityNotes } from '../../src/components/ActivityNotes';
import { ProjectCategorySelect } from '../../src/components/ProjectCategorySelect';
import '../../src/index.css';

function Fixture() {
  const [category, setCategory] = useState('');
  return <main className="p-4">
    <ProjectCategorySelect value={category} onChange={setCategory}
      endpoint="/api/tenders/demo/category" title="Extension du lycée" />
    <ActivityNotes tenderId="demo" />
  </main>;
}

i18nReady.then(() => createRoot(document.getElementById('root')!).render(<Fixture />));
