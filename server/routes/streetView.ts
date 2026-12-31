import type { Express } from 'express';
import { streetViewFor } from '../streetView';

const MIN_ADDRESS_LENGTH = 5;
const MAX_ADDRESS_LENGTH = 300;

export function registerStreetViewRoutes(app: Express): void {
  // `view: null` = aucune photo à cette adresse, distinct d'une panne (502) que l'écran peut retenter plus tard.
  app.get('/api/street-view', async (req, res) => {
    const address = typeof req.query.address === 'string' ? req.query.address.trim() : '';
    if (address.length < MIN_ADDRESS_LENGTH || address.length > MAX_ADDRESS_LENGTH) {
      return res.status(400).json({ error: 'Adresse invalide.' });
    }
    try {
      res.json({ view: await streetViewFor(address) });
    } catch (err: any) {
      console.warn('[street-view]', err?.message);
      res.status(502).json({ error: 'Vue de rue indisponible pour le moment.' });
    }
  });
}
