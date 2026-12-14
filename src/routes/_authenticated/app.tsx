import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { scanDocument } from "@/lib/scan.functions";
import { chatWithApp } from "@/lib/chat.functions";
import { speakText } from "@/lib/tts.functions";
import { checkIsAdmin } from "@/lib/admin.functions";
import { createOrderLink, listOrderResponses } from "@/lib/orders.functions";
import { computeAccess } from "@/lib/subscription";
import { AccessBanner, BlockedScreen, SurveyDialog } from "@/components/SubscriptionUI";
import { PdaPanel } from "@/components/PdaPanel";
import { useWebMCP } from "use-webmcp-tool";
import { runWebMCPTool } from "@/lib/webmcp-telemetry";
import { saveOwnAppData } from "@/lib/app-data-save";


export const Route = createFileRoute("/_authenticated/app")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Mon espace — Provende" },
      {
        name: "description",
        content:
          "Gérez votre inventaire de matières premières, vos formules et votre production dans votre espace privé Provende.",
      },
      { property: "og:title", content: "Mon espace — Provende" },
      {
        property: "og:description",
        content: "Inventaire, formules et production : vos données, votre compte.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AppPage,
});

type AppData = Record<string, unknown>;

const DATA_KEYS = [
  "materials",
  "finished",
  "formulas",
  "suppliers",
  "receipts",
  "movements",
  "production",
  "sales",
  "arrangements",
  "orders",
] as const;

function isEmptyPayload(data: AppData) {
  return Object.keys((data['days'] as Record<string, unknown>) ?? {}).length === 0 && DATA_KEYS.every((key) => {
    const value = (data as Record<string, unknown>)[key];
    return !Array.isArray(value) || value.length === 0;
  });
}

function AppPage() {
  const { user } = Route.useRouteContext();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const hadDataRef = useRef(false);
  const frameReadyRef = useRef(false);
  // Version (updated_at) des données affichées, et file des enregistrements pour les traiter un par un.
  const versionRef = useRef<string | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const [profileName, setProfileName] = useState<string>("");
  const [status, setStatus] = useState<"loading" | "ready">("loading");
  const [pdaOpen, setPdaOpen] = useState(false);
  const openAnalyst = () => setPdaOpen(true);
  useWebMCP({
    name: 'open_analyst',
    description: 'Ouvrir le panneau Analyste du compte connecté, comme le bouton Analyste.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    execute: () => runWebMCPTool('open_analyst', () => { openAnalyst(); return 'Panneau Analyste ouvert.'; }),
  });
  const dbRef = useRef<AppData | null>(null);
  const scan = useServerFn(scanDocument);
  const chat = useServerFn(chatWithApp);
  const tts = useServerFn(speakText);
  const fetchIsAdmin = useServerFn(checkIsAdmin);
  const makeLink = useServerFn(createOrderLink);
  const listResponses = useServerFn(listOrderResponses);
  const profileNameRef = useRef("");
  const { data: adminData } = useQuery({
    queryKey: ["me", "isAdmin", user.id],
    retry: false,
    queryFn: async () => {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return { isAdmin: false };
      try {
        return await fetchIsAdmin();
      } catch {
        return { isAdmin: false };
      }
    },
  });
  const [surveyOpen, setSurveyOpen] = useState(false);
  const { data: subRow, isFetched: subFetched } = useQuery({
    queryKey: ["me", "subscription", user.id],
    queryFn: async () => {
      const { data } = await supabase
        .from("subscriptions")
        .select("paid_until, promo")
        .eq("user_id", user.id)
        .maybeSingle();
      return data ?? null;
    },
  });
  const access =
    subFetched && adminData && !adminData.isAdmin
      ? computeAccess(user.created_at, subRow ?? null)
      : null;


  useEffect(() => {
    supabase
      .from("profiles")
      .select("full_name, company_name")
      .eq("id", user.id)
      .maybeSingle()
      .then(({ data }) => {
        setProfileName(data?.company_name || data?.full_name || user.email || "");
      });
  }, [user.id, user.email]);

  const postToFrame = useCallback((message: unknown) => {
    frameRef.current?.contentWindow?.postMessage(message, window.location.origin);
  }, []);

  const sendToFrame = useCallback(
    (data: AppData | null) => {
      dbRef.current = data;
      postToFrame({ type: "provende:init", data });
      setStatus("ready");
      frameReadyRef.current = true;
    },
    [postToFrame],
  );

  // Remplace les données de l'écran par la version du compte, sans rien enregistrer.
  const applyRemote = useCallback(
    (data: AppData | null, version: string | null) => {
      versionRef.current = version;
      hadDataRef.current = !!data && !isEmptyPayload(data);
      dbRef.current = data;
      postToFrame({ type: "provende:init", data });
    },
    [postToFrame],
  );

  useEffect(() => {
    async function onMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin || event.source !== frameRef.current?.contentWindow) return;
      const msg = event.data as {
        type?: string;
        data?: AppData;
        local?: AppData | null;
        file?: { name: string; mime: string; dataUrl: string };
        context?: {
          materials?: { id: string; name: string }[];
          formulas?: { id: string; name: string }[];
          finished?: { id: string; name: string }[];
        };
        question?: string;
        ids?: string[];
        snapshot?: string;
        history?: { role: "user" | "assistant"; content: string }[];
        text?: string;
        id?: number;
      };
      if (msg?.type === "provende:ready") {
        if (frameReadyRef.current) return;
        const { error: importError, data: imported } = await supabase.rpc("import_member_entries");
        if (importError) toast.error("Les saisies des membres restent en attente. Rechargez votre espace pour réessayer.");
        const importResult = imported as { count?: number } | null;
        if (importResult?.count) toast.success(`${importResult.count} saisie(s) de membres intégrée(s)`);
        const { data: row } = await supabase
          .from("app_data")
          .select("data, updated_at")
          .eq("user_id", user.id)
          .maybeSingle();
        versionRef.current = row?.updated_at ?? null;
        const stored = (row?.data ?? null) as AppData | null;
        const hasStored = stored && Object.keys(stored).length > 0;
        if (hasStored) {
          hadDataRef.current = !isEmptyPayload(stored);
          sendToFrame(stored);
          return;
        }
        hadDataRef.current = false;
        sendToFrame(null);
      }
      if ((msg?.type === "provende:save" || msg?.type === "provende:reset") && msg.data) {
        const isReset = msg.type === "provende:reset";
        if (!isReset && isEmptyPayload(msg.data) && hadDataRef.current) {
          toast.error(
            "Enregistrement bloqué : cet onglet est vide alors que votre compte contient des données. Rechargez la page.",
          );
          return;
        }
        const data = msg.data;
        const persist = async () => {
          if (isReset) {
            // Remise à zéro voulue et confirmée : elle remplace tout, quelle que soit la version.
            const { data: saved, error } = await supabase
              .from("app_data")
              .upsert({ user_id: user.id, data: data as never }, { onConflict: "user_id" })
              .select("updated_at")
              .maybeSingle();
            if (error || !saved) {
              toast.error(
                !error || /row-level security|policy/i.test(error.message)
                  ? "Accès suspendu : réglez votre abonnement pour enregistrer de nouvelles données."
                  : "Enregistrement impossible pour le moment",
              );
              return;
            }
            versionRef.current = saved.updated_at;
          } else {
            const outcome = await saveOwnAppData(user.id, data, versionRef.current);
            if (outcome.kind === "conflict") {
              applyRemote(outcome.data, outcome.version);
              toast.error(
                "Vos données ont été modifiées ailleurs (votre agent ou un autre appareil). L’écran a été mis à jour et rien n’a été effacé : refaites votre dernière saisie.",
                { duration: 12000 },
              );
              return;
            }
            if (outcome.kind !== "saved") {
              toast.error(
                outcome.kind === "refused"
                  ? "Accès suspendu : réglez votre abonnement pour enregistrer de nouvelles données."
                  : "Enregistrement impossible pour le moment",
              );
              return;
            }
            versionRef.current = outcome.version;
          }
          hadDataRef.current = !isEmptyPayload(data);
          dbRef.current = data;
        };
        saveChainRef.current = saveChainRef.current.then(persist, persist);
        await saveChainRef.current;
      }
      if (msg?.type === "provende:scan" && msg.file) {
        try {
          const result = await scan({
            data: {
              mimeType: msg.file.mime,
              fileName: msg.file.name,
              dataUrl: msg.file.dataUrl,
              today: new Date().toISOString().slice(0, 10),
              materials: msg.context?.materials ?? [],
              formulas: msg.context?.formulas ?? [],
              finished: msg.context?.finished ?? [],
            },
          });
          postToFrame({ type: "provende:scan-result", rows: result.rows });
        } catch (error) {
          postToFrame({
            type: "provende:scan-error",
            message:
              error instanceof Error ? error.message : "La lecture du document a échoué.",
          });
        }
      }
      if (msg?.type === "provende:chat" && msg.question) {
        try {
          const result = await chat({
            data: {
              question: msg.question,
              today: new Date().toISOString().slice(0, 10),
              history: msg.history ?? [],
              snapshot: (msg.snapshot ?? "").slice(0, 30000),
              structured: dbRef.current ?? undefined,
            },
          });
          postToFrame({
            type: "provende:chat-reply",
            answer: result.answer,
            rows: result.rows,
            order: result.order,
          });
        } catch (error) {
          postToFrame({
            type: "provende:chat-error",
            message: error instanceof Error ? error.message : "Réponse impossible pour le moment.",
          });
        }
      }
      if (msg?.type === "provende:tts" && typeof msg.text === "string") {
        try {
          const r = await tts({ data: { text: msg.text.slice(0, 1500) } });
          postToFrame({ type: "provende:tts-result", id: msg.id, audio: r.audio });
        } catch {
          postToFrame({ type: "provende:tts-result", id: msg.id, audio: null });
        }
      }
      if (msg?.type === "provende:order-link") {
        const m = msg as unknown as { orderId: string; snapshot: Parameters<typeof makeLink>[0]["data"]["snapshot"] };
        try {
          const { token } = await makeLink({ data: { orderId: m.orderId, snapshot: { ...m.snapshot, company: profileNameRef.current } } });
          postToFrame({ type: "provende:order-link-result", orderId: m.orderId, url: `${window.location.origin}/commande/${token}` });
        } catch {
          postToFrame({ type: "provende:order-link-result", orderId: m.orderId, url: null });
        }
      }
    }
    // Au retour sur l'onglet : si le compte a changé ailleurs (agent, autre appareil), on recharge l'écran.
    function refreshIfChanged() {
      if (document.visibilityState !== "visible" || !frameReadyRef.current) return;
      const check = async () => {
        const { data: head } = await supabase.from("app_data").select("updated_at").eq("user_id", user.id).maybeSingle();
        if (!head || head.updated_at === versionRef.current) return;
        const { data: row } = await supabase.from("app_data").select("data, updated_at").eq("user_id", user.id).maybeSingle();
        if (!row || row.updated_at === versionRef.current) return;
        applyRemote((row.data ?? null) as AppData | null, row.updated_at);
        toast.success("Données mises à jour avec les dernières saisies de votre compte.");
      };
      saveChainRef.current = saveChainRef.current.then(check, check);
    }
    document.addEventListener("visibilitychange", refreshIfChanged);
    window.addEventListener("focus", refreshIfChanged);
    async function pushResponses() {
      if (!frameReadyRef.current) return;
      try {
        const { responses } = await listResponses();
        if (responses.length) postToFrame({ type: "provende:order-responses", responses });
      } catch {}
    }
    const first = setTimeout(pushResponses, 3000);
    const timer = setInterval(pushResponses, 60000);
    window.addEventListener("message", onMessage);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfChanged);
      window.removeEventListener("focus", refreshIfChanged);
      window.removeEventListener("message", onMessage);
    };
  }, [user.id, sendToFrame, postToFrame, applyRemote, scan, chat, tts, makeLink, listResponses]);
  useEffect(() => { profileNameRef.current = profileName; }, [profileName]);


  async function handleSignOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2 sm:gap-3 sm:px-5 sm:py-3">
        <span className="shrink-0 font-display text-lg text-foreground">Provende</span>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 text-xs sm:gap-3 sm:text-sm">
          <span className="hidden max-w-[12rem] truncate text-muted-foreground sm:inline">{profileName}</span>
          <Link
            to="/membres"
            className="rounded-lg border border-border px-3 py-1.5 font-semibold text-foreground transition-colors hover:bg-secondary"
          >
            Membres
          </Link>
          {adminData?.isAdmin && (
            <Link
              to="/superadmin"
              className="rounded-lg bg-primary px-3 py-1.5 font-semibold text-primary-foreground transition-opacity hover:opacity-90"
            >
              Superadmin
            </Link>
          )}
          <button
            onClick={openAnalyst}
            className="rounded-lg border border-border px-3 py-1.5 font-semibold text-foreground transition-colors hover:bg-secondary"
          >
            Analyste
          </button>
          <button
            onClick={() => setSurveyOpen(true)}
            className="rounded-lg border border-border px-3 py-1.5 font-semibold text-foreground transition-colors hover:bg-secondary"
          >
            Donner mon avis
          </button>
          <button
            onClick={handleSignOut}
            className="rounded-lg border border-border px-3 py-1.5 font-semibold text-foreground transition-colors hover:bg-secondary"
          >
            Se déconnecter
          </button>
        </div>
      </header>
      {access && <AccessBanner access={access} onSurvey={() => setSurveyOpen(true)} />}
      {access?.kind === "blocked" ? (
        <BlockedScreen onSurvey={() => setSurveyOpen(true)} />
      ) : (
        <>
          {status === "loading" && (
            <p className="px-5 py-2 text-xs text-muted-foreground">Chargement de vos données…</p>
          )}
          <iframe
            ref={frameRef}
            src="/provende.html"
            title="Provende — Inventaire & Production"
            allow="microphone; clipboard-write"
            className="w-full flex-1 border-0"
          />
        </>
      )}
      {surveyOpen && <SurveyDialog userId={user.id} onClose={() => setSurveyOpen(false)} />}
      {pdaOpen && (
        <PdaPanel
          formulas={(
            (dbRef.current?.["formulas"] as { id: string; name?: string }[] | undefined) ?? []
          ).map((f) => ({ id: String(f.id), name: String(f.name ?? f.id) }))}
          onClose={() => setPdaOpen(false)}
        />
      )}
    </div>
  );
}
