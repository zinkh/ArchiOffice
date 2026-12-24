import 'i18next';

// i18next 27 exige par défaut les variables d'une chaîne dans chaque appel à t(). Les traductions
// ne sont pas typées ici et t() est passé en paramètre à de nombreux composants : on garde le typage souple.
declare module 'i18next' {
  interface CustomTypeOptions {
    strictInterpolationChecks: false;
  }
}
