/** Réponse de GET /api/street-view : photo de rue la plus proche d'une adresse (server/streetView.ts). */
export interface StreetView {
  /** `panorama` : photo à 360°, à recadrer vers le bâtiment. `photo` : cliché ordinaire, affiché tel quel. */
  kind: 'panorama' | 'photo';
  /** Photo réduite (2 048 px de large). */
  imageUrl: string;
  /** Angle entre le centre du panorama et le bâtiment, en degrés. */
  yaw: number;
  /** Tuiles pleine résolution du panorama, quand la photo en propose. */
  tiles: { template: string; tileWidth: number; tileHeight: number; cols: number; rows: number } | null;
  /** Date de la prise de vue (ISO), si elle est connue. */
  takenAt: string | null;
  producer: string | null;
  license: string | null;
  /** Page de la photo sur Panoramax. */
  sourceUrl: string;
}
