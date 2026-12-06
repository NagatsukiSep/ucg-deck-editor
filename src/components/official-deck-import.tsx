'use client';
import { useI18n } from '@/i18n/I18nProvider';
import { translations, TranslationKey } from '@/i18n';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAppContext } from '@/context/AppContext';
import { DeckDraft, DeckEdition } from '@/types/deckCard';
import { DeckLanguageSelect } from '@/components/deck-language-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
export function OfficialDeckImport({onImport, targetEdition, onBusyChange}: {
  onImport?: (draft: DeckDraft) => void;
  targetEdition?: DeckEdition;
  onBusyChange?: (busy: boolean) => void;
}) {
  const {t} = useI18n();
  const [code,setCode] = useState(''), [busy,setBusy] = useState(false), [error,setError] = useState('');
  const [selectedEdition, setSelectedEdition] = useState<DeckEdition>('ja');
  const [unresolved, setUnresolved] = useState<{code: string; count: number}[]>([]);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);
  const {setDraft} = useAppContext();
  const router = useRouter();
  const openEditor = (draft: DeckDraft) => {
    if (onImport) onImport(draft);
    else {
      setDraft(draft);
      router.push('/new');
    }
  };

  return <form className="space-y-3" onSubmit={async event=>{
    event.preventDefault();
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    onBusyChange?.(true);
    setError('');
    setUnresolved([]);
    try {
      const response = await fetch('/api/official-deck', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({code, target: targetEdition ?? selectedEdition}),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(35000)]),
      });
      const result = await response.json();
      if (pending.current !== request) return;
      if (!response.ok) {
        setError(result.errorKey && Object.prototype.hasOwnProperty.call(translations.ja, result.errorKey) ? t(result.errorKey as TranslationKey) : t('official.error.generic'));
        if (Array.isArray(result.cards)) setUnresolved(result.cards);
        return;
      }
      openEditor({edition: result.edition, cards: result.cards, conversionIssues: result.issues});
    } catch (error) {
      if (pending.current === request) {
        setError(error instanceof Error && error.name === 'TimeoutError' ? t('official.timeout') : t('official.error.generic'));
      }
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setBusy(false);
        onBusyChange?.(false);
      }
    }
  }}>
    {targetEdition === undefined && (
      <DeckLanguageSelect id="official-deck-edition" value={selectedEdition} onChange={setSelectedEdition} disabled={busy} />
    )}
    <Label htmlFor="official-deck-code">{t("official.code")}</Label>
    <Input id="official-deck-code" value={code} onChange={e => {setCode(e.target.value); setError(''); setUnresolved([]);}} placeholder={t("official.placeholder")} disabled={busy} autoCapitalize="none" autoCorrect="off" spellCheck={false} required className="text-base md:text-sm" />
    <Button type="submit" disabled={busy || !code.trim()} className="w-full">{busy ? t("official.loading") : t("official.read")}</Button>
    {error && <div role="alert" className="text-sm text-red-700">
      <p>{error}</p>
      {unresolved.length > 0 && <ul className="mt-2 list-disc pl-5">
        {unresolved.map(card => <li key={card.code}>{card.code} × {card.count}</li>)}
      </ul>}
    </div>}
  </form>;
}
