import { describe, expect, it } from 'vitest';
import { oauthReturnPath } from './oauth-return-path';
describe('retour OAuth sécurisé', () => {
  it('conserve la demande et le fragment', () => expect(oauthReturnPath('/.lovable/oauth/consent?authorization_id=abc#confirm')).toBe('/.lovable/oauth/consent?authorization_id=abc#confirm'));
  it.each(['//outside.invalid', '/\\outside.invalid', '/auth\u0000', 'https://outside.invalid', undefined])('refuse une destination externe ou invalide %s', value => expect(oauthReturnPath(value)).toBe('/'));
});
