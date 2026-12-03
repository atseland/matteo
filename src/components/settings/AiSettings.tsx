"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { AiSettingsResponse } from "@/app/api/ai/route";
import type { StartedLogin } from "@/lib/ai/chatgpt-login";
import { LOGIN_FAILURES, OPENROUTER_SUGGESTED_LIMIT_USD, type LoginFailure } from "@/lib/ai/login-results";

type Provider = AiSettingsResponse["providers"][number];
type PendingLogin = StartedLogin & { providerId: string };
/** A message that belongs to one provider's card, shown there instead of at the top of the page. */
type CardMessage = { providerId: string; kind: "error" | "notice"; text: string };
/** The one panel open at a time: an API key form, the ChatGPT paste panel or the note before OpenRouter. */
type OpenPanel = { providerId: string; kind: "key" | "confirm-redirect" } | null;

async function readError(res: Response): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.error ?? "Noe gikk galt. Prøv igjen.";
}

export function AiSettings({
  welcome,
  loginResult,
  recommended,
}: {
  welcome: boolean;
  loginResult?: "ok" | LoginFailure;
  /** The recommended model per provider: the tutor eval's choice. */
  recommended: Record<string, string>;
}) {
  const [data, setData] = useState<AiSettingsResponse | null>(null);
  const [error, setError] = useState<string | null>(
    loginResult && loginResult !== "ok" ? LOGIN_FAILURES[loginResult] : null
  );
  const [notice, setNotice] = useState<string | null>(
    loginResult === "ok" ? "Tilkoblet! Du kan begynne å chatte." : null
  );
  const [cardMessage, setCardMessage] = useState<CardMessage | null>(null);
  const [panel, setPanel] = useState<OpenPanel>(null);
  const [login, setLogin] = useState<PendingLogin | null>(null);
  const [modelStatus, setModelStatus] = useState<{ kind: "saved" | "error"; text: string } | null>(null);
  const savedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const load = useCallback(async () => {
    const res = await fetch("/api/ai").catch(() => null);
    if (res?.ok) setData(await res.json());
    else setError(res ? await readError(res) : "Fikk ikke kontakt med serveren. Last siden på nytt.");
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load();
    return () => clearTimeout(savedTimer.current);
  }, [load]);

  // A sign-in result is shown once: drop it from the address so a reload doesn't show it again.
  useEffect(() => {
    if (loginResult) window.history.replaceState(null, "", "/settings");
  }, [loginResult]);

  function clearMessages() {
    setError(null);
    setNotice(null);
    setCardMessage(null);
  }

  async function cancelLogin() {
    const id = login?.id;
    setLogin(null);
    if (id) await fetch(`/api/ai/login/${id}`, { method: "DELETE" }).catch(() => null);
  }

  function openPanel(next: OpenPanel) {
    clearMessages();
    if (login) void cancelLogin();
    setPanel(next);
  }

  async function startLogin(provider: Provider) {
    clearMessages();
    setPanel(null);
    if (login) void cancelLogin();
    const res = await fetch(`/api/ai/${provider.id}/login`, { method: "POST" }).catch(() => null);
    if (!res?.ok) {
      const text = res ? await readError(res) : "Fikk ikke kontakt med serveren. Prøv igjen.";
      return setCardMessage({ providerId: provider.id, kind: "error", text });
    }
    const started: StartedLogin = await res.json();
    // OpenRouter returns to the app by itself; ChatGPT needs the address pasted back.
    if (provider.loginKind === "redirect") return window.location.assign(started.authUrl);
    setLogin({ ...started, providerId: provider.id });
  }

  /** Returns an error message for the panel, or null when the login completed. */
  async function submitCode(code: string): Promise<string | null> {
    if (!login) return null;
    const providerId = login.providerId;
    const res = await fetch(`/api/ai/login/${login.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    }).catch(() => null);
    if (!res) return "Fikk ikke kontakt med serveren. Prøv igjen.";
    if (res.status === 400) return readError(res); // bad paste: let the user try again
    setLogin(null);
    if (!res.ok) {
      setCardMessage({ providerId, kind: "error", text: await readError(res) });
      return null;
    }
    setCardMessage({ providerId, kind: "notice", text: "Tilkoblet! Du kan begynne å chatte." });
    await load();
    return null;
  }

  /** Returns an error message for the form, or null when the key was saved. */
  async function saveApiKey(provider: Provider, apiKey: string): Promise<string | null> {
    const res = await fetch(`/api/ai/${provider.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey }),
    }).catch(() => null);
    if (!res) return "Fikk ikke kontakt med serveren. Prøv igjen.";
    if (!res.ok) return readError(res);
    setPanel(null);
    setCardMessage({ providerId: provider.id, kind: "notice", text: `${provider.name} er koblet til. Du kan begynne å chatte.` });
    await load();
    return null;
  }

  async function disconnect(provider: Provider) {
    clearMessages();
    setPanel(null);
    const res = await fetch(`/api/ai/${provider.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      return setCardMessage({ providerId: provider.id, kind: "error", text: "Kunne ikke koble fra. Prøv igjen." });
    }
    // The key OpenRouter issued lives on until the student deletes it there.
    setCardMessage({
      providerId: provider.id,
      kind: "notice",
      text:
        provider.id === "openrouter" && provider.connection === "oauth"
          ? "OpenRouter er koblet fra. Nøkkelen Matteo fikk, kan du slette under Keys på openrouter.ai."
          : `${provider.name} er koblet fra.`,
    });
    await load();
  }

  async function selectModel(value: string) {
    clearTimeout(savedTimer.current);
    setModelStatus(null);
    const [providerId, modelId] = value.split("::");
    const res = await fetch("/api/ai", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerId, modelId }),
    }).catch(() => null);
    if (!res?.ok) {
      const text = res ? await readError(res) : "Fikk ikke kontakt med serveren. Prøv igjen.";
      return setModelStatus({ kind: "error", text });
    }
    await load();
    setModelStatus({ kind: "saved", text: "Lagret. Neste svar kommer fra denne modellen." });
    savedTimer.current = setTimeout(() => setModelStatus(null), 4000);
  }

  if (!data) {
    return (
      <p role={error ? "alert" : undefined} className="text-sm text-[var(--text-secondary)]">
        {error ?? "Laster..."}
      </p>
    );
  }

  const connected = data.providers.filter((p) => p.connection && !p.unreadable);
  const unreadable = data.providers.filter((p) => p.unreadable);
  const demo = data.selected?.demo;
  const selectedValue = data.selected ? `${data.selected.providerId}::${data.selected.modelId}` : "";

  return (
    <div className="space-y-10">
      {unreadable.length > 0 && (
        <p role="alert" className="rounded-xl bg-[var(--error-bg)] px-4 py-3 text-sm text-[var(--error)]">
          Vi kan ikke lese {unreadable.map((p) => p.name).join(" og ")}-tilkoblingen din akkurat nå. Koble til på nytt
          under, så fungerer den igjen.
        </p>
      )}
      {connected.length === 0 && unreadable.length === 0 && demo && (
        <div className="rounded-2xl bg-[var(--accent-light)] px-5 py-4 text-[15px] leading-relaxed text-[var(--accent-hover)]">
          <p>
            {welcome && <strong>Velkommen! </strong>}
            Du kan begynne å chatte med en gang. Det er gratis, med opptil {demo.dailyLimit} svar om dagen.
          </p>
          <Link
            href="/chat"
            className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-[var(--accent-hover)] px-4 text-sm font-medium text-white hover:opacity-90"
          >
            Begynn å chatte
          </Link>
          <p className="mt-3 text-sm">
            Har du ChatGPT Plus eller Pro? Logg inn under, så får du samme lærer uten grensen.
          </p>
        </div>
      )}
      {connected.length === 0 && unreadable.length === 0 && !demo && (
        <div className="rounded-2xl bg-[var(--accent-light)] px-5 py-4 text-[15px] leading-relaxed text-[var(--accent-hover)]">
          <p>
            {welcome && <strong>Velkommen! </strong>}
            Før du kan chatte, må du koble til en AI som kan svare deg. Det tar et par minutter.
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
            <li>Har du ChatGPT Plus eller Pro? Trykk «Logg inn med ChatGPT» under.</li>
            <li>Ellers: Google Gemini har et gratis nivå. Lag en nøkkel hos Google og lim den inn.</li>
          </ul>
        </div>
      )}

      {notice && (
        <p role="status" className="rounded-xl bg-[var(--accent-light)] px-4 py-3 text-sm text-[var(--accent-hover)]">
          {notice}{" "}
          <Link href="/chat" className="font-medium underline">
            Gå til chatten
          </Link>
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl bg-[var(--error-bg)] px-4 py-3 text-sm text-[var(--error)]">
          {error}
        </p>
      )}

      {connected.length > 0 && (
        <section>
          <h2 id="model-heading" className="text-base font-semibold">Modell</h2>
          <p id="model-help" className="mt-1 text-sm text-[var(--text-secondary)]">
            Den anbefalte modellen forklarte best i testene våre. Andre kan være raskere eller grundigere.
          </p>
          <select
            aria-labelledby="model-heading"
            aria-describedby="model-help model-status"
            className="mt-3 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-base pointer-fine:text-[15px]"
            value={selectedValue}
            onChange={(e) => void selectModel(e.target.value)}
          >
            {connected.map((provider) => (
              <optgroup key={provider.id} label={provider.name}>
                {provider.models.map((m) => (
                  <option key={m.id} value={`${provider.id}::${m.id}`}>
                    {m.name}
                    {recommended[provider.id] === m.id ? " (anbefalt)" : ""}
                    {m.vision ? "" : " · kan ikke lese bilder"}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <p
            id="model-status"
            role={modelStatus?.kind === "error" ? "alert" : "status"}
            className={`mt-2 min-h-5 text-sm ${modelStatus?.kind === "error" ? "text-[var(--error)]" : "text-[var(--accent)]"}`}
          >
            {modelStatus && (modelStatus.kind === "saved" ? `✓ ${modelStatus.text}` : modelStatus.text)}
          </p>
        </section>
      )}

      <section>
        <h2 className="text-base font-semibold">{connected.length > 0 ? "Tilkoblinger" : demo ? "Bruk din egen AI-konto (valgfritt)" : "Koble til en AI"}</h2>
        <ul className="mt-3 space-y-3">
          {data.providers.map((provider) => {
            const message = cardMessage?.providerId === provider.id ? cardMessage : null;
            const titleId = `provider-${provider.id}`;
            return (
              <li key={provider.id} className="rounded-2xl border border-[var(--border)] px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p id={titleId} className="font-medium">
                      {provider.name}
                    </p>
                    <p className="mt-0.5 text-sm text-[var(--text-secondary)]">{provider.description}</p>
                  </div>
                  <ConnectionBadge connection={provider.connection} unreadable={provider.unreadable} />
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  {provider.oauthLabel && (
                    <Button
                      describedBy={titleId}
                      onClick={() =>
                        provider.loginKind === "redirect"
                          ? openPanel({ providerId: provider.id, kind: "confirm-redirect" })
                          : void startLogin(provider)
                      }
                      primary={!provider.connection || provider.unreadable}
                    >
                      {provider.oauthLabel}
                    </Button>
                  )}
                  {!provider.devOnly && (
                    <Button
                      describedBy={titleId}
                      onClick={() =>
                        openPanel(
                          panel?.providerId === provider.id && panel.kind === "key"
                            ? null
                            : { providerId: provider.id, kind: "key" }
                        )
                      }
                      primary={!provider.oauthLabel && (!provider.connection || provider.unreadable)}
                    >
                      {provider.connection === "api_key" ? "Bytt API-nøkkel" : "Bruk API-nøkkel"}
                    </Button>
                  )}
                  {provider.connection && (
                    <Button describedBy={titleId} onClick={() => void disconnect(provider)}>
                      Koble fra
                    </Button>
                  )}
                </div>

                {message && (
                  <p
                    role={message.kind === "error" ? "alert" : "status"}
                    className={`mt-3 text-sm ${message.kind === "error" ? "text-[var(--error)]" : "text-[var(--accent)]"}`}
                  >
                    {message.text}
                    {message.kind === "notice" && provider.connection && (
                      <>
                        {" "}
                        <Link href="/chat" className="font-medium underline">
                          Gå til chatten
                        </Link>
                      </>
                    )}
                  </p>
                )}

                {panel?.providerId === provider.id && panel.kind === "key" && (
                  <ApiKeyForm
                    provider={provider}
                    onSave={(key) => saveApiKey(provider, key)}
                    onCancel={() => setPanel(null)}
                  />
                )}

                {panel?.providerId === provider.id && panel.kind === "confirm-redirect" && (
                  <OpenRouterNote
                    onContinue={() => void startLogin(provider)}
                    onCancel={() => setPanel(null)}
                  />
                )}

                {login && login.providerId === provider.id && (
                  <LoginPanel key={login.id} login={login} onSubmitCode={submitCode} onCancel={cancelLogin} />
                )}
              </li>
            );
          })}
        </ul>
        <p className="mt-4 text-xs leading-relaxed text-[var(--text-secondary)]">
          Nøkler og innlogginger lagres kryptert og brukes bare til dine egne spørsmål. Bruken betales hos
          leverandøren, under deres vilkår.
        </p>
      </section>
    </div>
  );
}

function ConnectionBadge({ connection, unreadable }: { connection: Provider["connection"]; unreadable: boolean }) {
  if (unreadable) {
    return (
      <span className="rounded-full bg-[var(--error-bg)] px-2.5 py-1 text-xs font-medium text-[var(--error)]">
        Må kobles til på nytt
      </span>
    );
  }
  if (!connection) return null;
  return (
    <span className="rounded-full bg-[var(--accent-light)] px-2.5 py-1 text-xs font-medium text-[var(--accent-hover)]">
      {connection === "oauth" ? "Innlogget" : "Tilkoblet med nøkkel"}
    </span>
  );
}

function Button({
  children,
  onClick,
  primary,
  describedBy,
  type = "button",
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  primary?: boolean;
  /** The card's title, so a screen reader hears which provider the button is for. */
  describedBy?: string;
  type?: "button" | "submit";
  disabled?: boolean;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      aria-describedby={describedBy}
      className={`min-h-10 rounded-xl px-3.5 py-2 text-sm font-medium disabled:opacity-50 pointer-coarse:min-h-11 ${
        primary
          ? "bg-[var(--text-primary)] text-[var(--surface)] hover:opacity-90"
          : "border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
      }`}
    >
      {children}
    </button>
  );
}

function ApiKeyForm({
  provider,
  onSave,
  onCancel,
}: {
  provider: Provider;
  onSave: (key: string) => Promise<string | null>;
  onCancel: () => void;
}) {
  const id = useId();
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="mt-4 space-y-2 rounded-xl bg-[var(--surface-secondary)] p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setPending(true);
        setError(await onSave(value.trim()));
        setPending(false);
      }}
    >
      <label htmlFor={id} className="block text-sm font-medium">
        API-nøkkel for {provider.name}
      </label>
      <p className="text-sm text-[var(--text-secondary)]">
        <a href={provider.apiKeyUrl} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline">
          Hent en nøkkel her
        </a>{" "}
        (åpnes i en ny fane), og lim den inn.
      </p>
      <input
        id={id}
        type="password"
        autoComplete="off"
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={provider.apiKeyPlaceholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={`w-full rounded-xl border bg-[var(--surface)] px-3.5 py-2.5 font-mono text-base pointer-fine:text-sm ${
          error ? "border-[var(--error)]" : "border-[var(--border)]"
        }`}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-[var(--error)]">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button type="submit" primary disabled={pending || !value.trim()}>
          {pending ? "Sjekker nøkkelen..." : "Lagre nøkkel"}
        </Button>
        <Button onClick={onCancel}>Avbryt</Button>
      </div>
    </form>
  );
}

/** What happens on OpenRouter's (English) pages, before the student is sent there. */
function OpenRouterNote({ onContinue, onCancel }: { onContinue: () => void; onCancel: () => void }) {
  return (
    <div className="mt-4 space-y-3 rounded-xl bg-[var(--surface-secondary)] p-4 text-sm leading-relaxed">
      <p className="font-medium">Før du går videre</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Du sendes til openrouter.ai, en egen tjeneste. Siden er på engelsk.</li>
        <li>Der lager du en konto eller logger inn.</li>
        <li>
          OpenRouter koster penger. Du betaler der, og velger selv en beløpsgrense for hvor mye Matteo kan bruke (vi foreslår {OPENROUTER_SUGGESTED_LIMIT_USD} dollar).
          Er du under 18, bør du spørre en forelder først.
        </li>
        <li>Når du er ferdig, kommer du tilbake hit av deg selv.</li>
      </ul>
      <div className="flex flex-wrap gap-2 pt-1">
        <Button primary onClick={onContinue}>
          Fortsett til OpenRouter
        </Button>
        <Button onClick={onCancel}>Avbryt</Button>
      </div>
    </div>
  );
}

function LoginPanel({
  login,
  onSubmitCode,
  onCancel,
}: {
  login: PendingLogin;
  onSubmitCode: (code: string) => Promise<string | null>;
  onCancel: () => Promise<void>;
}) {
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canPaste = typeof navigator !== "undefined" && Boolean(navigator.clipboard?.readText);

  async function paste() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setCode(text.trim());
    } catch {
      setError("Fikk ikke lest utklippstavlen. Lim inn selv: trykk og hold i feltet, og velg Lim inn.");
    }
  }

  return (
    <div className="mt-4 space-y-3 rounded-xl bg-[var(--surface-secondary)] p-4 text-sm leading-relaxed">
      <p className="font-medium">Logg inn med ChatGPT i fire steg</p>
      <ol className="list-decimal space-y-2 pl-5">
        <li>
          <a
            href={login.authUrl}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-[var(--accent)] underline"
          >
            Åpne innloggingssiden
          </a>{" "}
          (en ny fane), og logg inn med ChatGPT-kontoen din.
        </li>
        <li>
          Etterpå havner du på en side som ikke laster, med en melding som «Kan ikke koble til» eller «This site
          can&apos;t be reached». <strong>Det er helt riktig.</strong>
        </li>
        <li>
          Kopier hele adressen fra adresselinjen på den siden. Den begynner med{" "}
          <code className="whitespace-nowrap text-xs">http://127.0.0.1:1455</code>.
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[var(--text-secondary)]">
            <li>På PC eller Mac: klikk i adresselinjen, merk alt (Ctrl+A eller Cmd+A) og kopier (Ctrl+C eller Cmd+C).</li>
            <li>På mobil: trykk på adresselinjen, trykk og hold på adressen, og velg Kopier.</li>
          </ul>
        </li>
        <li>Kom tilbake til denne fanen, lim inn adressen under og trykk «Fullfør».</li>
      </ol>
      <form
        className="space-y-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setPending(true);
          setError(await onSubmitCode(code));
          setPending(false);
        }}
      >
        <label htmlFor={`code-${login.id}`} className="block font-medium">
          Adressen fra adresselinjen
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id={`code-${login.id}`}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="http://127.0.0.1:1455/auth/callback?code=..."
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `code-${login.id}-error` : undefined}
            className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 font-mono text-base pointer-fine:text-xs"
          />
          {canPaste && <Button onClick={() => void paste()}>Lim inn</Button>}
        </div>
        {error && (
          <p id={`code-${login.id}-error`} role="alert" className="text-[var(--error)]">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" primary disabled={pending || !code.trim()}>
            {pending ? "Kobler til..." : "Fullfør"}
          </Button>
          <Button onClick={() => void onCancel()}>Avbryt</Button>
        </div>
      </form>
    </div>
  );
}
