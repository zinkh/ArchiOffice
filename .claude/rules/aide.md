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

- **Tout nouvel écran a sa fiche** dans `src/lib/aide/fiches.ts` (route, résumé, étapes, au moins une capture).
  `src/lib/__tests__/aideCouverture.test.ts` compare les fiches aux routes de `src/App.tsx` et fait échouer la CI sinon.
  Choix de Khaldoun (23/12/2026) : seuls les nouveaux écrans bloquent. L'évolution d'un écran existant ne bloque pas ;
  mettre quand même sa fiche à jour si elle existe.
- `src/lib/aide/couverture.ts` : `ECRANS_SANS_FICHE` (pages publiques ou techniques, motif obligatoire) et
  `ECRANS_A_DOCUMENTER` (écrans antérieurs à la règle). Cette seconde liste ne fait que diminuer : baisser
  `PLAFOND_A_DOCUMENTER` dans le test à chaque fiche écrite.
- **Captures** dans `public/aide/<cle de la fiche>/<nom>.webp`, 400 Ko au plus, largeur 1 600 px conseillée. WebP
  seulement : le PNG serait préchargé par le service worker chez tous les utilisateurs. Tout visuel généré pendant le
  développement d'un écran (capture, aperçu) y est versé, s'il montre l'écran réel et non une maquette.
- **Données fictives uniquement** : le dossier est public. Aucun nom de personne, de client ou de cabinet réel.
- Les libellés cités entre guillemets sont ceux de `src/locales/fr.ts`.
- Pas de tiret cadratin dans les fiches.
