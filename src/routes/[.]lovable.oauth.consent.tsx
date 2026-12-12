import { createFileRoute, redirect, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';

export const Route = createFileRoute('/.lovable/oauth/consent')({
  ssr: false,
  staticData: { sitemap: false },
  head: () => ({ meta: [
    { title: 'Connexion d’un assistant — Suivi Provende' },
    { name: 'description', content: 'Autorisez un assistant à consulter votre compte Suivi Provende en toute confidentialité.' },
    { property: 'og:title', content: 'Connexion d’un assistant — Suivi Provende' },
    { property: 'og:description', content: 'Choisissez si un assistant peut consulter vos stocks, formules et consommations.' },
    { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary' },
  ] }),
  validateSearch: (s: Record<string, unknown>) => ({ authorization_id: typeof s['authorization_id'] === 'string' ? s['authorization_id'] : '' }),
  beforeLoad: async ({ search, location }) => {
    if (!search.authorization_id) throw new Error('Cette demande de connexion est absente ou invalide. Relancez la connexion depuis votre assistant.');
    const { data, error } = await supabase.auth.getSession();
    if (error) throw new Error('Impossible de vérifier votre connexion. Réessayez.');
    if (!data.session) throw redirect({ to: '/auth', search: { next: location.pathname + location.searchStr + location.hash } });
    return { accountEmail: data.session.user.email ?? '' };
  },
  loader: async ({ location }) => {
    const id = new URLSearchParams(location.searchStr).get('authorization_id');
    if (!id) throw new Error('Demande de connexion absente.');
    const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
    if (error) throw new Error('Cette demande est expirée ou indisponible. Relancez la connexion depuis votre assistant.');
    if (data && 'redirect_url' in data && data.redirect_url) throw redirect({ href: data.redirect_url });
    if (!data || !('client' in data)) throw new Error('Demande de connexion invalide.');
    return data;
  },
  pendingComponent: () => <main className="p-8 text-foreground">Vérification de la demande…</main>,
  errorComponent: ({ error }) => <main className="mx-auto max-w-lg px-5 py-16 text-foreground"><h1 className="font-display text-2xl">Connexion impossible</h1><p className="my-6" role="alert">{error instanceof Error ? error.message : 'La demande est indisponible. Réessayez.'}</p><Button asChild variant="outline"><Link to="/">Retour à Provende</Link></Button></main>,
  component: Consent,
});
function Consent() {
  const details = Route.useLoaderData();
  const { accountEmail } = Route.useRouteContext();
  const { authorization_id } = Route.useSearch();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function decide(approve: boolean) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = approve ? await supabase.auth.oauth.approveAuthorization(authorization_id) : await supabase.auth.oauth.denyAuthorization(authorization_id);
      if (result.error) throw new Error(approve ? 'L’autorisation a échoué. Réessayez.' : 'Le refus n’a pas pu être confirmé. Réessayez.');
      if (!result.data?.redirect_url) throw new Error('La connexion n’a pas pu se terminer. Relancez-la depuis votre assistant.');
      window.location.assign(result.data.redirect_url);
    } catch (e) { setError(e instanceof Error ? e.message : 'La connexion a échoué.'); setBusy(false); }
  }
  const clientName = details.client.name || 'cet assistant';
  const labels: Record<string, string> = { openid: 'Votre identité', email: 'Votre adresse e-mail', profile: 'Votre profil' };
  return <main className="flex min-h-screen items-center justify-center bg-background px-5 py-12">
    <section className="w-full max-w-lg space-y-5 rounded-lg border border-border bg-card p-6 text-foreground shadow-lg">
      <span className="font-display text-xl">Suivi Provende</span>
      <h1 className="font-display text-2xl">Connecter {clientName} à Suivi Provende</h1>
      <p className="break-all text-sm text-muted-foreground">Compte : {accountEmail}</p>
      <p>{clientName} pourra consulter vos stocks, vos formules et vos consommations en votre nom, sans les modifier.</p>
      <p className="break-all text-sm text-muted-foreground">Destination : {details.redirect_uri}</p>
      <ul className="space-y-1 text-sm">{details.scope.split(/\s+/).filter(Boolean).map(scope => <li key={scope}>{labels[scope] ?? `Permission supplémentaire demandée : ${scope}`}</li>)}</ul>
      <p className="text-sm text-muted-foreground">Cette connexion ne contourne pas vos permissions. Aucun autre compte, même administrateur, n’accède à vos données privées.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-3"><Button disabled={busy} onClick={() => decide(true)}>{busy ? 'Un instant…' : 'Autoriser'}</Button><Button disabled={busy} variant="outline" onClick={() => decide(false)}>Refuser</Button></div>
    </section>
  </main>;
}
