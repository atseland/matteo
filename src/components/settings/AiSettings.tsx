"use client";

import { useCallback, useEffect, useState } from "react";
import type { AiSettingsResponse } from "@/app/api/ai/route";
import type { StartedLogin } from "@/lib/ai/chatgpt-login";
import { LOGIN_FAILURES, type LoginFailure } from "@/lib/ai/login-results";

type Provider = AiSettingsResponse["providers"][number];
type PendingLogin = StartedLogin & { providerId: string };

async function readError(res: Response): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.error ?? "Noe gikk galt. Prøv igjen.";
}

export function AiSettings({ welcome, loginResult }: { welcome: boolean; loginResult?: "ok" | LoginFailure }) {
  const [data, setData] = useState<AiSettingsResponse | null>(null);
  const [error, setError] = useState<string | null>(
    loginResult && loginResult !== "ok" ? LOGIN_FAILURES[loginResult] : null
  );
  const [notice, setNotice] = useState<string | null>(
    loginResult === "ok" ? "Tilkoblet! Du kan begynne å chatte." : null
  );
  const [keyFormFor, setKeyFormFor] = useState<string | null>(null);
  const [login, setLogin] = useState<PendingLogin | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/ai");
    if (res.ok) setData(await res.json());
    else setError(await readError(res));
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load();
  }, [load]);

  // A sign-in result is shown once: drop it from the address so a reload doesn't show it again.
  useEffect(() => {
    if (loginResult) window.history.replaceState(null, "", "/settings");
  }, [loginResult]);

  async function startLogin(provider: Provider) {
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/ai/${provider.id}/login`, { method: "POST" });
    if (!res.ok) return setError(await readError(res));
    const started: StartedLogin = await res.json();
    // OpenRouter returns to the app by itself; ChatGPT needs the address pasted back.
    if (provider.loginKind === "redirect") return window.location.assign(started.authUrl);
    setLogin({ ...started, providerId: provider.id });
  }

  async function cancelLogin() {
    const id = login?.id;
    setLogin(null);
    if (id) await fetch(`/api/ai/login/${id}`, { method: "DELETE" }).catch(() => null);
  }

  /** Returns an error message for the panel, or null when the login completed. */
  async function submitCode(code: string): Promise<string | null> {
    if (!login) return null;
    const res = await fetch(`/api/ai/login/${login.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    }).catch(() => null);
    if (!res) return "Fikk ikke kontakt med serveren. Prøv igjen.";
    if (res.status === 400) return readError(res); // bad paste: let the user try again
    setLogin(null);
    if (!res.ok) {
      setError(await readError(res));
      return null;
    }
    setNotice("Tilkoblet! Du kan begynne å chatte.");
    await load();
    return null;
  }

  async function saveApiKey(provider: Provider, apiKey: string) {
    setError(null);
    const res = await fetch(`/api/ai/${provider.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey }),
    });
    if (!res.ok) return setError(await readError(res));
    setKeyFormFor(null);
    setNotice(`${provider.name} er koblet til.`);
    await load();
  }

  async function disconnect(provider: Provider) {
    setError(null);
    await fetch(`/api/ai/${provider.id}`, { method: "DELETE" });
    // The key OpenRouter issued lives on until the student deletes it there.
    setNotice(
      provider.id === "openrouter" && provider.connection === "oauth"
        ? "OpenRouter er koblet fra. Nøkkelen Mattelæreren fikk, kan du slette under Keys på openrouter.ai."
        : `${provider.name} er koblet fra.`
    );
    await load();
  }

  async function selectModel(value: string) {
    const [providerId, modelId] = value.split("::");
    const res = await fetch("/api/ai", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerId, modelId }),
    });
    if (!res.ok) return setError(await readError(res));
    await load();
  }

  if (!data) {
    return <p className="text-sm text-[var(--text-tertiary)]">{error ?? "Laster..."}</p>;
  }

  const connected = data.providers.filter((p) => p.connection);
  const demo = data.selected?.demo;

  return (
    <div className="space-y-10">
      {welcome && connected.length === 0 && demo && (
        <div className="rounded-2xl bg-[var(--accent-light)] px-5 py-4 text-sm leading-relaxed text-[var(--accent-hover)]">
          <strong>Velkommen!</strong> Du kan begynne å chatte med en gang: i demoen svarer {data.selected?.name},
          og du får {demo.dailyLimit} svar om dagen. Har du ChatGPT Plus/Pro, kan du logge inn under for å bruke
          samme modell på ditt eget abonnement, uten grense fra oss.
        </div>
      )}
      {welcome && connected.length === 0 && !demo && (
        <div className="rounded-2xl bg-[var(--accent-light)] px-5 py-4 text-sm leading-relaxed text-[var(--accent-hover)]">
          <strong>Velkommen!</strong> Mattelæreren bruker din egen AI-konto, så du har full
          kontroll over hvilken modell som brukes og hva det koster. Koble til én av leverandørene
          under for å komme i gang. Har du ChatGPT Plus/Pro, kan du logge inn direkte. Med
          OpenRouter logger du inn én gang og får Claude, Gemini og GPT. Gemini har et gratis nivå.
        </div>
      )}

      {notice && (
        <p role="status" className="text-sm text-[var(--accent)]">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-[var(--error)]">
          {error}
        </p>
      )}

      <section>
        <h2 className="text-base font-semibold">Modell</h2>
        {connected.length === 0 && demo ? (
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            Du bruker demoen: {data.selected?.name}, {demo.dailyLimit} svar om dagen. Logg inn med ChatGPT for å
            bruke samme modell på ditt eget abonnement, eller koble til en annen leverandør for å velge modell selv.
          </p>
        ) : connected.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            Koble til en leverandør for å velge modell.
          </p>
        ) : (
          <>
            <select
              aria-label="Modell"
              className="mt-3 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[15px]"
              value={data.selected ? `${data.selected.providerId}::${data.selected.modelId}` : ""}
              onChange={(e) => void selectModel(e.target.value)}
            >
              {connected.map((provider) => (
                <optgroup key={provider.id} label={provider.name}>
                  {provider.models.map((m) => (
                    <option key={m.id} value={`${provider.id}::${m.id}`}>
                      {m.name}
                      {m.vision ? " · leser bilder" : ""}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <p className="mt-2 text-xs text-[var(--text-tertiary)]">
              Velg en modell som «leser bilder» hvis du vil laste opp bilder av håndskrevne
              utregninger.
            </p>
          </>
        )}
      </section>

      <section>
        <h2 className="text-base font-semibold">Tilkoblinger</h2>
        <ul className="mt-3 space-y-3">
          {data.providers.map((provider) => (
            <li
              key={provider.id}
              className="rounded-2xl border border-[var(--border)] px-5 py-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{provider.name}</p>
                  <p className="mt-0.5 text-sm text-[var(--text-secondary)]">
                    {provider.description}
                  </p>
                </div>
                <ConnectionBadge connection={provider.connection} />
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                {provider.oauthLabel && (
                  <Button onClick={() => void startLogin(provider)} primary={!provider.connection}>
                    {provider.oauthLabel}
                  </Button>
                )}
                {!provider.devOnly && (
                  <Button
                    onClick={() => setKeyFormFor(keyFormFor === provider.id ? null : provider.id)}
                    primary={!provider.oauthLabel && !provider.connection}
                  >
                    {provider.connection === "api_key" ? "Bytt API-nøkkel" : "Bruk API-nøkkel"}
                  </Button>
                )}
                {provider.connection && (
                  <Button onClick={() => void disconnect(provider)}>Koble fra</Button>
                )}
              </div>

              {keyFormFor === provider.id && (
                <ApiKeyForm provider={provider} onSave={(key) => saveApiKey(provider, key)} />
              )}

              {login && login.providerId === provider.id && (
                <LoginPanel key={login.id} login={login} onSubmitCode={submitCode} onCancel={cancelLogin} />
              )}
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs leading-relaxed text-[var(--text-tertiary)]">
          Nøkler og innloggingstokens lagres kryptert (AES-256-GCM) og brukes bare til dine egne
          forespørsler. Bruken faktureres av leverandøren, under deres vilkår.
        </p>
      </section>
    </div>
  );
}

function ConnectionBadge({ connection }: { connection: Provider["connection"] }) {
  if (!connection) {
    return (
      <span className="rounded-full bg-[var(--surface-secondary)] px-2.5 py-1 text-xs text-[var(--text-tertiary)]">
        Ikke tilkoblet
      </span>
    );
  }
  return (
    <span className="rounded-full bg-[var(--accent-light)] px-2.5 py-1 text-xs font-medium text-[var(--accent-hover)]">
      {connection === "oauth" ? "Innlogget" : "API-nøkkel"}
    </span>
  );
}

function Button({
  children,
  onClick,
  primary,
}: {
  children: React.ReactNode;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        primary
          ? "rounded-xl bg-[var(--text-primary)] px-3.5 py-2 text-sm font-medium text-[var(--surface)] hover:opacity-90"
          : "rounded-xl border border-[var(--border)] px-3.5 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
      }
    >
      {children}
    </button>
  );
}

function ApiKeyForm({ provider, onSave }: { provider: Provider; onSave: (key: string) => Promise<void> }) {
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);

  return (
    <form
      className="mt-4 space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setPending(true);
        await onSave(value.trim());
        setPending(false);
      }}
    >
      <label className="block text-sm">
        API-nøkkel{" "}
        <a
          href={provider.apiKeyUrl}
          target="_blank"
          rel="noreferrer"
          className="text-[var(--accent)] hover:underline"
        >
          (hent en her)
        </a>
        <input
          type="password"
          autoComplete="off"
          required
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={provider.apiKeyPlaceholder}
          className="mt-1.5 w-full rounded-xl border border-[var(--border)] px-3.5 py-2.5 font-mono text-sm"
        />
      </label>
      <button
        type="submit"
        disabled={pending || !value.trim()}
        className="rounded-xl bg-[var(--text-primary)] px-3.5 py-2 text-sm font-medium text-[var(--surface)] disabled:opacity-50"
      >
        {pending ? "Lagrer..." : "Lagre nøkkel"}
      </button>
    </form>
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

  return (
    <div className="mt-4 space-y-3 rounded-xl bg-[var(--surface-secondary)] p-4 text-sm leading-relaxed">
      <p>
        <strong>1.</strong>{" "}
        <a
          href={login.authUrl}
          target="_blank"
          rel="noreferrer"
          className="font-medium text-[var(--accent)] underline"
        >
          Åpne innloggingssiden
        </a>{" "}
        og logg inn med ChatGPT-kontoen din.
      </p>
      <p>
        <strong>2.</strong> Etterpå havner du på en side som ikke laster (adressen starter med{" "}
        <code className="text-xs">http://127.0.0.1:1455</code>). Det er meningen. Kopier hele
        adressen fra adressefeltet og lim den inn her:
      </p>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setPending(true);
          setError(await onSubmitCode(code));
          setPending(false);
        }}
      >
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          aria-label="Adressen fra adressefeltet"
          placeholder="http://127.0.0.1:1455/auth/callback?..."
          className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-xs"
        />
        <button
          type="submit"
          disabled={pending || !code.trim()}
          className="rounded-xl bg-[var(--text-primary)] px-3 py-2 text-sm font-medium text-[var(--surface)] disabled:opacity-50"
        >
          {pending ? "Kobler til..." : "Fullfør"}
        </button>
      </form>
      {error && (
        <p role="alert" className="text-[var(--error)]">
          {error}
        </p>
      )}
      <button type="button" onClick={() => void onCancel()} className="text-xs text-[var(--text-secondary)] underline">
        Avbryt
      </button>
    </div>
  );
}
