import { describe, expect, it } from 'vitest';
import { parseHeaderIp, resolveClientIp } from '../server/clientIp';

const req = (headers: Record<string, string>, ip = '10.0.0.1') => ({ headers, ip });

describe('resolveClientIp', () => {
  it('ignore les en-têtes quand CLIENT_IP_HEADER n\'est pas réglée', () => {
    expect(resolveClientIp(req({ 'do-connecting-ip': '203.0.113.7' }), undefined)).toBe('10.0.0.1');
  });

  it('lit l\'en-tête nommé quand il porte une IP valide', () => {
    expect(resolveClientIp(req({ 'do-connecting-ip': '203.0.113.7' }), 'DO-Connecting-IP')).toBe('203.0.113.7');
  });

  it('retombe sur req.ip si l\'en-tête est absent ou invalide', () => {
    expect(resolveClientIp(req({}), 'do-connecting-ip')).toBe('10.0.0.1');
    expect(resolveClientIp(req({ 'do-connecting-ip': 'pas-une-ip' }), 'do-connecting-ip')).toBe('10.0.0.1');
  });

  it('prend le premier élément d\'une liste et accepte IPv6', () => {
    expect(parseHeaderIp('203.0.113.7, 10.0.0.2')).toBe('203.0.113.7');
    expect(parseHeaderIp('2001:db8::1')).toBe('2001:db8::1');
    expect(parseHeaderIp(undefined)).toBeNull();
  });
});
