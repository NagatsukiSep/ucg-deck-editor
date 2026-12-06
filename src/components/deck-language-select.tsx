"use client";

import { Label } from "@/components/ui/label";
import { useI18n } from "@/i18n/I18nProvider";
import { DeckEdition, deckEditions, isDeckEdition } from "@/types/deckCard";

export function DeckLanguageSelect({id, value, onChange, disabled}: {
  id: string;
  value: DeckEdition;
  onChange: (edition: DeckEdition) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{t("deck.edition")}</Label>
      <select
        id={id}
        className="w-full rounded-md border bg-background px-3 py-2 text-sm"
        value={value}
        disabled={disabled}
        onChange={event => {
          if (isDeckEdition(event.target.value)) onChange(event.target.value);
        }}
      >
        {Object.entries(deckEditions).map(([edition, label]) => (
          <option key={edition} value={edition}>{label}</option>
        ))}
      </select>
    </div>
  );
}
