---
paths:
  - "src/App.tsx"
  - "src/lib/aide/**"
  - "src/lib/supportContent.ts"
  - "src/components/aide/**"
  - "src/pages/Support.tsx"
  - "public/aide/**"
---

# Aide de l'application : guide des écrans

- **L'aide se met à jour en une PR groupée**, le 1er et le 15 de chaque mois (choix de Khaldoun, 23/12/2026). Ne pas
  ouvrir de PR d'aide à chaque modification. Une fiche peut être écrite dans la PR d'un écran, sans obligation.
- **L'aide ne bloque pas les autres PR** : `src/lib/__tests__/aideCouverture.test.ts` compare les fiches
  (`src/lib/aide/fiches.ts`) aux routes de `src/App.tsx` et signale les écarts par un avertissement. La PR groupée le
  lance avec `AIDE_STRICTE=1` : tout écran signalé doit alors avoir sa fiche (route, résumé, étapes, une capture).
- `src/lib/aide/couverture.ts` : `ECRANS_SANS_FICHE` (pages publiques ou techniques, motif obligatoire) et
  `ECRANS_A_DOCUMENTER` (écrans antérieurs à la règle). Cette seconde liste ne fait que diminuer : baisser
  `PLAFOND_A_DOCUMENTER` dans le test à chaque fiche écrite.
- **Captures** dans `public/aide/<cle de la fiche>/<nom>.webp`, 400 Ko au plus, largeur 1 600 px conseillée. WebP
  seulement : le PNG serait préchargé par le service worker chez tous les utilisateurs. Tout visuel généré pendant le
  développement d'un écran (capture, aperçu) y est versé, s'il montre l'écran réel et non une maquette.
- **Données fictives uniquement** : le dossier est public. Aucun nom de personne, de client ou de cabinet réel.
- Les libellés cités entre guillemets sont ceux de `src/locales/fr.ts`.
- Pas de tiret cadratin dans les fiches.
