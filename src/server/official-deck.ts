import { createHash, randomInt } from 'node:crypto';
import { readFile, mkdir, writeFile, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { artworkConversionMappings, catalog, catalogCardNumbers, readDeck } from './cards-v2';
import type { CardDetail, DeckConversionIssue, DeckEdition } from '@/types/deckCard';
import { officialSigningKey } from './official-signing-key';
const root = path.join(process.cwd(), 'carddata/.cache');
const inflight = new Map<string, Promise<unknown>>();
const publishedDetailPath = '/toc-api/v1/app/cardGroup/getPublishDetail';
const defaultService = {host: 'app-admin.ultraman-cardgame.com', locale: 'ja_JP', tenant: '1'};
const englishService = {host: 'app-admin-us.ultraman-cardgame.com', locale: 'en_US', tenant: '2'};
export class OfficialDeckError extends Error {
  constructor(message: string, public status = 502, public cards?: (Pick<DeckConversionIssue, "code" | "count"> & Partial<DeckConversionIssue>)[]) { super(message); }
}
export function officialCode(input: string): string {
  let code = input.trim();
  if (code.startsWith('https://')) {
    const url = new URL(code);
    if (![defaultService.host, englishService.host].includes(url.hostname) || url.pathname !== publishedDetailPath) throw new OfficialDeckError('official.error.url', 400);
    code = url.searchParams.get('code') || '';
  }
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(code)) throw new OfficialDeckError('official.error.code', 400);
  return code;
}
async function fetchDetail(code: string): Promise<unknown> {
  const cache = path.join(root, 'official-decks', `${code}.json`);
  try { if (Date.now() - (await stat(cache)).mtimeMs < 5 * 60 * 1000) return JSON.parse(await readFile(cache, 'utf8')); } catch { /* Cache miss. */ }
  let key: string;
  try { key = await officialSigningKey(); }
  catch { throw new OfficialDeckError('official.error.signing', 503); }
  const detail = await requestPublishedDeck(code, key, defaultService)
    ?? await requestPublishedDeck(code, key, englishService);
  if (!detail) throw new OfficialDeckError('official.error.missing', 404);
  try { await mkdir(path.dirname(cache), {recursive:true}); const temp = `${cache}.${process.pid}.tmp`; await writeFile(temp, JSON.stringify(detail)); await rename(temp,cache); } catch { /* Cache is optional. */ }
  return detail;
}
async function requestPublishedDeck(code: string, key: string, service: typeof defaultService): Promise<unknown> {
  const timestamp = String(Date.now()), nonce = String(randomInt(1000000));
  // Match the official client's low-byte UTF-16 signature encoding.
  const utf16 = Buffer.from(JSON.stringify({code}) + nonce + timestamp + key, 'utf16le');
  const bytes = Buffer.alloc(utf16.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = utf16[i * 2];
  const signature = createHash('md5').update(bytes).digest('hex');
  let response: Response;
  try {
    response = await fetch(`https://${service.host}${publishedDetailPath}?${new URLSearchParams({code})}`, {
      headers:{'api-access-token':'', l:service.locale, tid:service.tenant, v:'1.1', timestamp, nonce, signature}, signal:AbortSignal.timeout(15000), cache:'no-store'
    });
  } catch { throw new OfficialDeckError('official.error.connection'); }
  if (response.status === 404) return undefined;
  if (!response.ok) throw new OfficialDeckError('official.error.fetch');
  const result = await response.json();
  return result.code === 0 ? result.data : undefined;
}

const lists = ['superHeroList', 'superMonsterList', 'sceneList', 'superMachineList', 'speedUpCardList'] as const;

const normalizeNumber = (value: string) => value.normalize('NFKC').trim().toUpperCase();

const editions = new Map<string, DeckEdition>([['1', 'ja'], ['2', 'en'], ['7', 'ko']]);

function imageRegion(value: unknown) {
  if (typeof value !== 'string') return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || !/^tsuburaya-[a-z]+-prod\.oss-accelerate\.aliyuncs\.com$/.test(url.hostname)) return undefined;
  return url.pathname.match(/^\/(?:cards|file)\/(\d+)\//)?.[1];
}

function parseOfficialDeck(raw: unknown) {
  if (!raw || typeof raw !== 'object') throw new OfficialDeckError('official.error.format');
  const detail = raw as Record<string, unknown>;
  const rows: {id: string; code: string; count: number; edition?: DeckEdition}[] = [];
  for (const key of lists) {
    const list = detail[key];
    if (list == null) continue;
    if (!Array.isArray(list)) throw new OfficialDeckError('official.error.format');
    for (const card of list) {
      if (!card || !Number.isSafeInteger(card.id) || !Number.isInteger(card.count) || card.count < 1 || card.count > 50) {
        throw new OfficialDeckError('official.error.card');
      }
      const regions = new Set([imageRegion(card.imageUrl), imageRegion(card.cdnImageUrl)].filter(region => region !== undefined));
      rows.push({
        id: String(card.id),
        code: typeof card.code === 'string' ? normalizeNumber(card.code) : '',
        count: card.count,
        edition: regions.size === 1 ? editions.get([...regions][0]) : undefined,
      });
    }
  }

  const total = rows.reduce((sum, card) => sum + card.count, 0);
  if (total < 1 || total > 50) throw new OfficialDeckError('official.error.count', 422);
  const detected = new Set(rows.flatMap(card => card.edition ? [card.edition] : []));
  const unidentified = rows.filter(card => !card.edition);
  if (unidentified.length || detected.size !== 1) {
    const cards = new Map<string, number>();
    for (const card of detected.size > 1 ? rows : unidentified) {
      const label = card.code || card.id;
      cards.set(label, (cards.get(label) ?? 0) + card.count);
    }
    throw new OfficialDeckError('official.error.edition', 422, [...cards].map(([code, count]) => ({code, count})));
  }
  const edition = [...detected][0];
  return {name: typeof detail.name === 'string' ? detail.name : '', rows, edition, total};
}

async function cardsForEdition(rows: {id: string; count: number}[], edition: DeckEdition, targeted = false) {
  const quantities = new Map<string, number>();
  for (const {id, count} of rows) quantities.set(id, (quantities.get(id) ?? 0) + count);
  const byId = new Map((await catalog(edition, targeted ? [...quantities.keys()] : undefined)).map(card => [card.id, card]));
  if ([...quantities.keys()].some(id => !byId.has(id))) throw new OfficialDeckError('official.error.unknown', 422);
  return [...quantities].map(([id, count]) => ({...byId.get(id)!, count}));
}

type ConversionCard = {
  original: CardDetail;
  current: CardDetail;
  count: number;
  alias: boolean;
};

async function convertArtworkStep(cards: ConversionCard[], source: DeckEdition, target: DeckEdition) {
  const ids = [...new Set(cards.map(card => card.current.id))];
  const mappings = await artworkConversionMappings(source, target, ids);
  const targetIds = [...new Set([...mappings.values()].flatMap(mapping => mapping.id == null ? [] : [mapping.id]))];
  const byId = new Map((await catalog(target, targetIds)).map(card => [card.id, card]));
  const resolved: ConversionCard[] = [];
  const unresolved: ConversionCard[] = [];
  for (const card of cards) {
    const mapping = mappings.get(card.current.id);
    const artwork = mapping?.id ? byId.get(mapping.id) : undefined;
    if (!mapping || !artwork) {
      unresolved.push(card);
      continue;
    }
    resolved.push({
      ...card,
      current: {...artwork, artwork_count: mapping.artworkCount},
      alias: card.alias || mapping.alias,
    });
  }
  const issues: DeckConversionIssue[] = [];
  if (unresolved.length) {
    const inferred = unresolved.filter(card => mappings.get(card.current.id)?.id !== null);
    const codes = [...new Set(inferred.flatMap(card => card.current.code ? [normalizeNumber(card.current.code)] : []))];
    const targetCodes = await catalogCardNumbers(target, codes);
    issues.push(...unresolved.map(({original, current, count}): DeckConversionIssue => ({
      code: original.code ? `${original.code} / ${original.id}` : original.id,
      count,
      name: original.detail_name,
      edition: target,
      reason: mappings.get(current.id)?.id === null
        ? 'unavailable'
        : current.code && !targetCodes.has(normalizeNumber(current.code)) ? 'no_card' : 'no_artwork',
    })));
  }
  return {cards: resolved, issues};
}

export async function convertSavedDeck(code: string, targetEdition: DeckEdition, allowPartial = false) {
  const [deck] = await readDeck(code);
  if (!deck) throw new OfficialDeckError('official.error.missing', 404);
  if (deck.card_data_version !== 2 || deck.edition === targetEdition) throw new OfficialDeckError('official.error.input', 400);
  const rows = await cardsForEdition(JSON.parse(deck.deck_cards), deck.edition, true);
  const total = rows.reduce((sum, card) => sum + card.count, 0);
  if (total !== 50) throw new OfficialDeckError('official.error.count', 422);

  return convertDeckArtwork(rows, deck.edition, targetEdition, allowPartial);
}

async function convertDeckArtwork(
  rows: (CardDetail & {count: number})[],
  sourceEdition: DeckEdition,
  targetEdition: DeckEdition,
  allowPartial: boolean,
) {
  const source = rows.map(card => ({original: card, current: card, count: card.count, alias: false}));
  const viaJapanese = sourceEdition !== 'ja' && targetEdition !== 'ja';
  const intermediate = viaJapanese ? await convertArtworkStep(source, sourceEdition, 'ja') : {cards: source, issues: []};
  if (!allowPartial && intermediate.issues.length) {
    throw new OfficialDeckError('official.error.conversion', 422, intermediate.issues);
  }
  const converted = await convertArtworkStep(intermediate.cards, viaJapanese ? 'ja' : sourceEdition, targetEdition);
  const issues = [...intermediate.issues, ...converted.issues];
  if (!allowPartial && issues.length) throw new OfficialDeckError('official.error.conversion', 422, issues);

  const remainingByGroup = new Map<string, number>();
  for (const {current} of converted.cards) {
    const key = current.group_key ?? current.id;
    remainingByGroup.set(key, Math.min(remainingByGroup.get(key) ?? 50, current.limit_count ?? 4));
  }

  const quantities = new Map<string, CardDetail & {count: number}>();
  const aliasCounts: Record<string, number> = {};
  for (const {original, current, count, alias} of converted.cards) {
    const key = current.group_key ?? current.id;
    const remaining = remainingByGroup.get(key) ?? 0;
    const kept = Math.min(remaining, count);
    if (kept < count) {
      if (!allowPartial) throw new OfficialDeckError('official.error.limit', 422);
      issues.push({
        code: original.code ? `${original.code} / ${original.id}` : original.id,
        name: original.detail_name,
        count: count - kept,
        reason: 'limit',
        edition: targetEdition,
      });
    }
    if (kept <= 0) continue;
    remainingByGroup.set(key, remaining - kept);
    quantities.set(current.id, {...current, count: (quantities.get(current.id)?.count ?? 0) + kept});
    if (alias) aliasCounts[current.id] = (aliasCounts[current.id] ?? 0) + kept;
  }
  const cards = [...quantities.values()];
  return {cards, total: cards.reduce((sum, card) => sum + card.count, 0), aliasCounts, edition: targetEdition, issues};
}

export async function importOfficialDeck(input: string, targetEdition?: DeckEdition) {
  const code = officialCode(input);
  let pending = inflight.get(code);
  if (!pending) {
    pending = fetchDetail(code);
    inflight.set(code, pending);
  }
  let raw: unknown;
  try {
    raw = await pending;
  } finally {
    if (inflight.get(code) === pending) inflight.delete(code);
  }
  const {name, rows, edition, total} = parseOfficialDeck(raw);
  if (targetEdition && targetEdition !== edition) {
    const cards = await cardsForEdition(rows, edition, true);
    return {code, name, ...await convertDeckArtwork(cards, edition, targetEdition, true)};
  }
  return {code, name, edition, total, cards: await cardsForEdition(rows, edition), issues: []};
}
