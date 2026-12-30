import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useUser } from '../UserContext';
import { measuredPage, trackPage } from '../lib/analytics';

/** Signale les changements de page à la mesure d'audience (src/lib/analytics.ts). N'affiche rien. */
export default function AnalyticsTracker() {
  const { pathname, search } = useLocation();
  const { currentUser, isLoading } = useUser();
  const signedIn = !!currentUser;

  useEffect(() => {
    // Tant que la session n'est pas connue, « / » peut être l'accueil public ou le tableau de bord.
    if (!isLoading) trackPage(measuredPage(pathname, search, signedIn));
  }, [pathname, search, signedIn, isLoading]);

  return null;
}
