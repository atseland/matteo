"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AiSettingsResponse } from "@/app/api/ai/route";
import type { LoginView } from "@/lib/ai/oauth-login";

type Provider = AiSettingsResponse["providers"][number];

async function readError(res: Response): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.error ?? "Noe gikk galt. Prøv igjen.";
}

export function AiSettings({ welcome }: { welcome: boolean }) {
  const [data, setData] = useState<AiSettingsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [keyFormFor, setKeyFormFor] = useState<string | null>(null);
  const [login, setLogin] = useState<LoginView | null>(null);
  // The id of the login being shown, so late poll responses for a cancelled one are ignored.
  const activeLoginId = useRef<string | null>(null);
  useEffect(() => {
    activeLoginId.current = login?.id ?? null;
  }, [login]);

  const load = useCallback(async () => {
    const res = await fetch("/api/ai");
    if (res.ok) setData(await res.json());
    else setError(await readError(res));
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load();
  }, [load]);

  // Poll an OAuth login in progress until it settles.
  useEffect(() => {
    if (!login || ["success", "error", "cancelled"].includes(login.status)) return;
    const timer = setInterval(async () => {
      const res = await fetch(`/api/ai/login/${login.id}`).catch(() => null);
      if (activeLoginId.current !== login.id) return;
      if (!res) return; // transient network error; try again on the next tick
      if (!res.ok) {
        setLogin(null);
        setError(await readError(res));
        return;
      }
      const next: LoginView = await res.json();
      setLogin(next);
      if (next.status === "success") {
        setNotice("Tilkoblet! Du kan begynne å chatte.");
        void load();
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [login, load]);

  async function startLogin(provider: Provider) {
    setError(null);
    setNotice(null);
    const res = await fetch(`/api/ai/${provider.id}/login`, { method: "POST" });
    if (!res.ok) return setError(await readError(res));
    setLogin(await res.json());
  }

  async function cancelLogin() {
    const id = login?.id;
    activeLoginId.current = null;
    setLogin(null);
    if (id) await fetch(`/api/ai/login/${id}`, { method: "DELETE" });
  }

  async function submitCode(code: string) {
    if (!login) return;
    const res = await fetch(`/api/ai/login/${login.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    if (!res.ok) return setError(await readError(res));
    setLogin(await res.json());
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
    setNotice(`${provider.name} er koblet fra.`);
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

  return (
    <div className="space-y-10">
      {welcome && connected.length === 0 && (
        <div className="rounded-2xl bg-[var(--accent-light)] px-5 py-4 text-sm leading-relaxed text-[var(--accent-hover)]">
          <strong>Velkommen!</strong> Mattelæreren bruker din egen AI-konto, så du har full
          kontroll over hvilken modell som brukes og hva det koster. Koble til én av leverandørene
          under for å komme i gang. Har du ChatGPT Plus/Pro, kan du logge inn direkte. Gemini har et
          gratis nivå.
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
        {connected.length === 0 ? (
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
                <Button
                  onClick={() => setKeyFormFor(keyFormFor === provider.id ? null : provider.id)}
                  primary={!provider.oauthLabel && !provider.connection}
                >
                  {provider.connection === "api_key" ? "Bytt API-nøkkel" : "Bruk API-nøkkel"}
                </Button>
                {provider.connection && (
                  <Button onClick={() => void disconnect(provider)}>Koble fra</Button>
                )}
              </div>

              {keyFormFor === provider.id && (
                <ApiKeyForm provider={provider} onSave={(key) => saveApiKey(provider, key)} />
              )}

              {login && login.providerId === provider.id && (
                <LoginPanel login={login} onSubmitCode={submitCode} onCancel={cancelLogin} />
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
  login: LoginView;
  onSubmitCode: (code: string) => Promise<void>;
  onCancel: () => Promise<void>;
}) {
  const [code, setCode] = useState("");

  if (login.status === "success") {
    return <p className="mt-4 text-sm text-[var(--accent)]">Innlogging fullført.</p>;
  }
  if (login.status === "error") {
    return <p className="mt-4 text-sm text-[var(--error)]">{login.error}</p>;
  }
  if (login.status === "cancelled") return null;

  return (
    <div className="mt-4 space-y-3 rounded-xl bg-[var(--surface-secondary)] p-4 text-sm leading-relaxed">
      {login.status === "completing" ? (
        <p>Fullfører innloggingen...</p>
      ) : login.authUrl ? (
        <>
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
            og logg inn.
          </p>
          <p>
            <strong>2.</strong> Kjører du Mattelæreren på din egen maskin, fullføres tilkoblingen av
            seg selv. Ellers havner du på en side som ikke laster (adressen starter med{" "}
            <code className="text-xs">http://127.0.0.1:1455</code>). Kopier hele adressen fra
            adressefeltet og lim den inn her:
          </p>
          {login.needsCode && (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void onSubmitCode(code);
              }}
            >
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder={login.codePlaceholder ?? "http://127.0.0.1:1455/auth/callback?..."}
                className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={!code.trim()}
                className="rounded-xl bg-[var(--text-primary)] px-3 py-2 text-sm font-medium text-[var(--surface)] disabled:opacity-50"
              >
                Fullfør
              </button>
            </form>
          )}
        </>
      ) : login.deviceCode ? (
        <p>
          Gå til{" "}
          <a href={login.deviceCode.verificationUri} target="_blank" rel="noreferrer" className="underline">
            {login.deviceCode.verificationUri}
          </a>{" "}
          og skriv inn koden <strong className="font-mono">{login.deviceCode.userCode}</strong>.
        </p>
      ) : (
        <p>Starter innlogging...</p>
      )}
      <button type="button" onClick={() => void onCancel()} className="text-xs text-[var(--text-secondary)] underline">
        Avbryt
      </button>
    </div>
  );
}
