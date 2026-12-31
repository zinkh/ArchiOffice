export const formatNombre = (n: number, langue: string) =>
  n.toLocaleString(langue.startsWith('en') ? 'en-GB' : 'fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
