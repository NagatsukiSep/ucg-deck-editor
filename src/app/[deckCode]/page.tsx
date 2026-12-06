"use client";

import DeckBarChart from "@/components/deckBarChart";
import { ImageWithSkeleton } from "@/components/image-with-skelton";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAppContext } from "@/context/AppContext";
import { CardDetail, DeckAnalysis, DeckDraft, DeckEdition, deckEditions } from "@/types/deckCard";
import { analyzeDeck } from "@/utils/analyzeDeck";
import { saveDeckCode } from "@/utils/myDecks";
import { get } from "@/utils/request";
import { useRouter } from "next/navigation";
import { useEffect, useState, use, useRef, useCallback } from "react";
import { translations, TranslationKey } from "@/i18n";
import { useI18n } from "@/i18n/I18nProvider";

export default function Home(props: { params: Promise<{ deckCode: string }> }) {
  const params = use(props.params);
  const { deckCode } = params;
  const didRun = useRef(false);
  const [cardVersion, setCardVersion] = useState(1);
  const [edition, setEdition] = useState<DeckEdition>("ja");
  const [conversionOpen, setConversionOpen] = useState(false);
  const [converting, setConverting] = useState(false);
  const conversionRequest = useRef<AbortController | null>(null);
  const [conversionError, setConversionError] = useState<TranslationKey>();
  const [loadError, setLoadError] = useState("");
  const [is404, setIs404] = useState(false);
  const [deckCards, setDeckCards] = useState<CardDetail[]>([]);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [imageUrl, setImageUrl] = useState("");
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [deckAnalysis, setDeckAnalysis] = useState<DeckAnalysis>({});
  const [isSaveDialogOpen, setIsSaveDialogOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saveError, setSaveError] = useState("");
  const { t } = useI18n();

  const generateCollage = useCallback(
    async (cards: CardDetail[]) => {
      setIsGeneratingImage(true);
      try {
        const response = await fetch("/api/generate-image", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            images: cards.map((card) => ({
              imagePath: card.image_url,
              count: card.count,
              isScene: card.feature_value === "scene",
            })),
          }),
        });

        if (!response.ok) {
          throw new Error("Failed to generate collage");
        }

        const blob = await response.blob();
        setImageUrl(URL.createObjectURL(blob));
        setIsGeneratingImage(false);
      } catch (error) {
        console.error(error);
        alert(t("deck.generateImageFailed"));
      } finally {
        setIsGeneratingImage(false);
      }
    },
    [t]
  );

  const getDeckData = useCallback(async () => {
    setLoadingDetails(true);
    setLoadError(""); setIs404(false);
    try {
      const data = await get<{ deck_cards: string; card_data_version: number; edition: DeckEdition }>(
        `/deck?deck_code=${deckCode}`
      );
      if (data.length === 0) {
        setIs404(true);
        return;
      }

      const version = data[0].card_data_version || 1;
      const sourceEdition = data[0].edition ?? "ja";
      setCardVersion(version);
      setEdition(sourceEdition);
      // deck_cards をパースして ID一覧と count マップ作成
      const parsed: { id: string; count: number }[] = JSON.parse(
        data[0].deck_cards
      );
      const idToCount = new Map(parsed.map((card) => [String(card.id), card.count]));
      const cardIds = [...idToCount.keys()];
      const cardDetails = await get<CardDetail>(
        `/card_detail?ids=${cardIds.join(",")}&version=${version}&edition=${sourceEdition}`
      );
      if (version === 2 && cardDetails.length !== cardIds.length) throw new Error("Missing deck cards");
      const byId = new Map(cardDetails.map(c => [String(c.id), c]));
      const enrichedCards: CardDetail[] = cardIds.flatMap(id => byId.has(String(id)) ? [byId.get(String(id))!] : []).map((card) => ({
        ...card,
        count: idToCount.get(String(card.id)) ?? 0,
      }));

      // state に保存
      setDeckCards(enrichedCards);
      generateCollage(enrichedCards);
    } catch (error) {
      console.error("Failed to load deck:", error);
      setLoadError(t("deck.load.failed"));
    } finally { setLoadingDetails(false); }
  }, [deckCode, generateCollage, t]);

  useEffect(() => {
    const analysis = analyzeDeck(deckCards);
    setDeckAnalysis(analysis);
  }, [deckCards]);

  useEffect(() => {
    if (didRun.current) return; // 2回目以降はスキップ
    didRun.current = true;
    getDeckData();
  }, [getDeckData]);

  const { setDraft } = useAppContext();
  const router = useRouter();

  useEffect(() => () => conversionRequest.current?.abort(), []);

  const setLanguageDialogOpen = (open: boolean) => {
    setConversionOpen(open);
    setConversionError(undefined);
    if (!open) {
      conversionRequest.current?.abort();
      conversionRequest.current = null;
      setConverting(false);
    }
  };

  const convertDeck = async (target: DeckEdition) => {
    if (conversionRequest.current) return;
    const request = new AbortController();
    conversionRequest.current = request;
    setConverting(true);
    setConversionError(undefined);
    try {
      const params = new URLSearchParams({code: deckCode, target, partial: "1"});
      const response = await fetch(`/api/deck-conversion?${params}`, {
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(35000)]),
      });
      const result = await response.json();
      if (conversionRequest.current !== request) return;
      if (!response.ok) {
        const key = result.errorKey;
        setConversionError(typeof key === "string" && Object.prototype.hasOwnProperty.call(translations.ja, key)
          ? key as TranslationKey : "official.error.generic");
        return;
      }
      const converted: DeckDraft = {edition: result.edition, cards: result.cards, conversionIssues: result.issues};
      setDraft(converted);
      setConversionOpen(false);
      router.push("/new");
    } catch {
      if (conversionRequest.current === request) setConversionError("official.error.generic");
    } finally {
      if (conversionRequest.current === request) {
        conversionRequest.current = null;
        setConverting(false);
      }
    }
  };

  const handleSaveDeck = () => {
    if (!saveName.trim()) {
      alert(t("deck.saveNameRequired"));
      return;
    }
    const result = saveDeckCode(deckCode, saveName);
    if (result.alreadySaved) {
      setSaveError(t("deck.saveAlready"));
      return;
    }
    if (!result.saved) {
      alert(t("deck.saveFailed"));
      return;
    }
    setSaveError("");
    setIsSaveDialogOpen(false);
  };

  return (
    <div className="container mx-auto p-4 ">
      <h1 className="text-2xl font-bold mb-4">{t("deck.title")}</h1>
      {loadingDetails && <p role="status">{t("deck.load.loading")}</p>}
      {loadError && <div role="alert"><p>{loadError}</p><Button type="button" onClick={() => void getDeckData()}>{t("common.retry")}</Button></div>}
      {is404 && (
        <div>
          <p>{t("deck.notFound")}</p>
          <Button
            onClick={() => {
              window.location.href = "/";
            }}
            className="mt-4"
          >
            {t("deck.backToTop")}
          </Button>
        </div>
      )}

      {deckCards.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2 className="text-xl font-bold">
                {t("deck.infoTitle", { deckCode })}
              </h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {cardVersion === 2 && <p className="mb-4 text-sm">{t("deck.edition")} · {deckEditions[edition]}</p>}
            {cardVersion === 1 && <p className="mb-4 text-sm">{t("deck.legacyNotice")}</p>}
            <div className="flex flex-col lg:flex-row lg:items-start gap-4">
              <div className="w-full lg:w-1/2">
                <DeckBarChart analysis={deckAnalysis} />
              </div>
              <div className="w-full lg:w-1/2 grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Button
                  onClick={() => {
                    navigator.clipboard.writeText(deckCode);
                    alert(t("deck.copyCodeSuccess"));
                  }}
                  className="w-full"
                >
                  {t("deck.copyCode")}
                </Button>
                <Button
                  onClick={() => {
                    navigator.clipboard.writeText(
                      `${window.location.origin}/${deckCode}`
                    );
                    alert(t("deck.copyUrlSuccess"));
                  }}
                  className="w-full"
                >
                  {t("deck.copyUrl")}
                </Button>
                <Button
                  onClick={() => {
                    setSaveName(deckCode);
                    setSaveError("");
                    setIsSaveDialogOpen(true);
                  }}
                  className="w-full"
                >
                  {t("deck.saveToMyDecks")}
                </Button>
                <Button
                  onClick={() => {
                    window.open(imageUrl, "_blank");
                  }}
                  className="w-full"
                  disabled={isGeneratingImage}
                >
                  {isGeneratingImage
                    ? t("deck.loadingImage")
                    : t("deck.showImage")}
                </Button>
                <Button
                  disabled={cardVersion !== 2}
                  onClick={() => {
                    if (cardVersion !== 2) return;
                    setDraft({edition, cards: deckCards});
                    router.push("/new");
                  }}
                  className="w-full"
                >
                  {t("deck.fromDeck")}
                </Button>
                {cardVersion === 2 && (
                  <Button type="button" className="w-full" onClick={() => setLanguageDialogOpen(true)}>
                    {t("official.convertEdition")}
                  </Button>
                )}
              </div>
            </div>
            {loadingDetails ? (
              <p>{t("deck.loadingCards")}</p>
            ) : (
              <div className="card-grid mt-4">
                {deckCards.map((card) => (
                  <div key={card.id} className="w-full">
                    <div className="relative w-full aspect-[143/200]">
                      <ImageWithSkeleton
                        src={card.image_url}
                        fallbackSrc={card.thumbnail_image_url}
                        alt={card.detail_name}
                      />
                      <div className="absolute bottom-0 left-1/2 transform -translate-x-1/2 bg-[#171717] text-center rounded-sm px-2 py-1 mb-2 w-8">
                        <div className="text-white">{card.count}</div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
      <Dialog open={conversionOpen} onOpenChange={setLanguageDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("official.convertEdition")}</DialogTitle>
            <DialogDescription>{t("official.chooseEdition")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            {(Object.keys(deckEditions) as DeckEdition[]).filter(target => target !== edition).map(target => (
              <Button key={target} type="button" variant="outline" disabled={converting} onClick={() => void convertDeck(target)}>
                {deckEditions[target]}
              </Button>
            ))}
          </div>
          {converting && <p role="status">{t("official.converting")}</p>}
          {conversionError && <p role="alert" className="text-sm text-red-700">{t(conversionError)}</p>}
        </DialogContent>
      </Dialog>

      <Dialog open={isSaveDialogOpen} onOpenChange={setIsSaveDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("deck.saveDialogTitle")}</DialogTitle>
            <DialogDescription>
              {t("deck.saveDialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label htmlFor="saveDeckName" className="text-sm font-medium">
              {t("deck.saveDialogNameLabel")}
            </label>
            <Input
              id="saveDeckName"
              value={saveName}
              onChange={(event) => setSaveName(event.target.value)}
              placeholder={t("deck.saveDialogNamePlaceholder")}
            />
            {saveError && (
              <p className="text-sm text-red-600">{saveError}</p>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsSaveDialogOpen(false)}
            >
              {t("deck.saveDialogCancel")}
            </Button>
            <Button type="button" onClick={handleSaveDeck}>
              {t("deck.saveDialogSave")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
