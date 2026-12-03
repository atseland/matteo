"use client";

import { useState } from "react";
import { saveDisplaySettings } from "@/lib/client/display";
import type { DisplaySettings, TextSize, Theme } from "@/lib/display";
import { choiceCard, choiceInput } from "./choice";

const THEME_LABELS: Record<Theme, string> = {
  system: "Følg enheten",
  light: "Lyst",
  dark: "Mørkt",
  contrast: "Høy kontrast",
};

/** Each size is shown in its own size. */
const TEXT_SIZE_LABELS: Record<TextSize, { label: string; className: string }> = {
  normal: { label: "Vanlig", className: "text-[16px]" },
  large: { label: "Stor", className: "text-[19px]" },
  largest: { label: "Størst", className: "text-[22px]" },
};

/**
 * «Visning og tilgjengelighet»: theme, text size, less motion and graphs as tables. Kept on this device (a cookie) and
 * applied at once. `initial` is what the server rendered the page with.
 */
export function DisplaySettingsForm({ initial }: { initial: DisplaySettings }) {
  const [settings, setSettings] = useState(initial);

  function update(change: Partial<DisplaySettings>) {
    const next = { ...settings, ...change };
    setSettings(next);
    saveDisplaySettings(next);
  }

  return (
    <section aria-labelledby="display-heading" className="flex flex-col gap-5">
      <div>
        <h2 id="display-heading" className="text-[1.375rem] font-semibold">
          Visning og tilgjengelighet
        </h2>
        <p className="mt-1 text-[var(--text-secondary)]">
          Matteo følger innstillingene på enheten din. Her kan du overstyre dem på denne enheten.
        </p>
      </div>

      <fieldset>
        <legend className="mb-2.5 font-semibold">Tema</legend>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(10rem,100%),1fr))] gap-2.5">
          {(Object.keys(THEME_LABELS) as Theme[]).map((theme) => (
            <label key={theme} className={`${choiceCard} min-h-12 gap-2.5 rounded-[14px] px-3.5`}>
              <input
                type="radio"
                name="theme"
                checked={settings.theme === theme}
                onChange={() => update({ theme })}
                className={`${choiceInput} h-5 w-5`}
              />
              {THEME_LABELS[theme]}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2.5 font-semibold">Tekststørrelse</legend>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(10rem,100%),1fr))] gap-2.5">
          {(Object.keys(TEXT_SIZE_LABELS) as TextSize[]).map((size) => (
            <label key={size} className={`${choiceCard} min-h-14 gap-2.5 rounded-[14px] px-3.5`}>
              <input
                type="radio"
                name="text-size"
                checked={settings.textSize === size}
                onChange={() => update({ textSize: size })}
                className={`${choiceInput} h-5 w-5`}
              />
              <span className={TEXT_SIZE_LABELS[size].className}>{TEXT_SIZE_LABELS[size].label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        <label className="flex cursor-pointer items-start gap-3.5 border-b border-[var(--border)] px-[18px] py-4">
          <input
            type="checkbox"
            checked={settings.reduceMotion}
            onChange={(e) => update({ reduceMotion: e.target.checked })}
            className="h-6 w-6 shrink-0 accent-[var(--accent)]"
          />
          <span>
            <strong className="font-semibold">Mindre bevegelse</strong>
            <br />
            <span className="text-[var(--text-secondary)]">
              Ingenting blinker, glir eller toner inn, og siden ruller ikke mykt av seg selv.
            </span>
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-3.5 px-[18px] py-4">
          <input
            type="checkbox"
            checked={settings.graphsAsTable}
            onChange={(e) => update({ graphsAsTable: e.target.checked })}
            className="h-6 w-6 shrink-0 accent-[var(--accent)]"
          />
          <span>
            <strong className="font-semibold">Åpne grafer som tabell</strong>
            <br />
            <span className="text-[var(--text-secondary)]">
              Hver graf har en verditabell og en beskrivelse i tekst. Med dette valget vises tabellen først.
            </span>
          </span>
        </label>
      </div>
    </section>
  );
}
