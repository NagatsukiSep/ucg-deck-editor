import mysql, { RowDataPacket } from 'mysql2/promise';
import { randomBytes } from 'node:crypto';
import { CardDetail, DeckEdition, isDeckEdition } from '@/types/deckCard';

const pool = mysql.createPool({ host: process.env.TIDB_HOST, port: Number(process.env.TIDB_PORT || 4000), user: process.env.TIDB_USER, password: process.env.TIDB_PASSWORD, database: process.env.TIDB_DATABASE, ssl: { rejectUnauthorized: true }, connectionLimit: 4 });
const features: Record<string, string> = { '1': 'ultra_hero', '2': 'kaiju', '3': 'scene', '4': 'ultra_mech', '5': 'boost' };
const types: Record<string, string> = { '1': 'basic', '2': 'power', '3': 'speed', '4': 'armed', '6': 'invasion', '7': 'disaster', '10': 'devastation', '11': 'meteo' };
const parse = (v: unknown) => typeof v === 'string' ? JSON.parse(v) : v;
export async function catalog(edition: DeckEdition = 'ja', ids?: string[]): Promise<CardDetail[]> {
  if (ids?.length === 0) return [];
  const regional = edition !== 'ja';
  const table = regional ? 'cards_v2_regional' : 'cards_v2';
  const filters = regional ? ['edition=?'] : [];
  const params: string[] = regional ? [edition] : [];
  if (ids) {
    filters.push(`id IN (${ids.map(() => '?').join(',')})`);
    params.push(...ids);
  }
  const where = filters.length ? ` WHERE ${filters.join(' AND ')}` : '';
  const [rows] = await pool.execute<RowDataPacket[]>(`SELECT id, code, name, listing, detail FROM ${table}${where}`, params);
  if (regional && !ids && rows.length === 0) throw new Error('Regional catalog unavailable');
  const cards: CardDetail[] = rows.map(row => {
    const d = parse(row.detail), l = parse(row.listing);
    return { id: String(row.id), rarity: d.rarityText, management_number: l.managementNumber, detail_name: d.name, image_url: d.cdnImageUrl || d.imageUrl, thumbnail_image_url: d.imageUrl, level: d.level == null ? undefined : Number(d.level), character_name: d.characterName, feature_value: features[String(d.feature)], code: row.code, group_key: d.feature === '3' ? `scene:${d.name}` : `code:${row.code}`, limit_count: Number(l.limitCount ?? 4), card_data_version: 2, type_value: types[String(d.type)], effect: d.effect || '', subtitle: d.subtitle, flavor_text: d.other, pronunciation: d.pronounce };
  });
  const counts = new Map<string, number>();
  for (const card of cards) counts.set(card.group_key!, (counts.get(card.group_key!) || 0) + 1);
  return cards.map(card => ({...card, artwork_count: counts.get(card.group_key!)}));
}
export async function artworkConversionMappings(source: DeckEdition, target: DeckEdition, ids: string[]) {
  if (!ids.length) return new Map<string, {id: string | null; artworkCount: number; alias: boolean}>();
  const [rows] = await pool.execute<RowDataPacket[]>(`
    SELECT source_artwork_id, target_artwork_id, target_artwork_count, status
    FROM artwork_conversion_mappings
    WHERE source_edition=? AND target_edition=? AND status IN ('metadata', 'exact', 'alias', 'unavailable')
      AND source_artwork_id IN (${ids.map(() => '?').join(',')})
  `, [source, target, ...ids]);
  return new Map(rows.map(row => [
    String(row.source_artwork_id),
    {id: row.target_artwork_id == null ? null : String(row.target_artwork_id), artworkCount: Number(row.target_artwork_count), alias: row.status === 'alias'},
  ]));
}

export async function catalogCardNumbers(edition: DeckEdition, codes: string[]) {
  if (!codes.length) return new Set<string>();
  const table = edition === 'ja' ? 'cards_v2' : 'cards_v2_regional';
  const scope = edition === 'ja' ? '' : 'edition=? AND ';
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT DISTINCT code FROM ${table} WHERE ${scope}code IN (${codes.map(() => '?').join(',')})`,
    edition === 'ja' ? codes : [edition, ...codes],
  );
  return new Set(rows.map(row => String(row.code).normalize('NFKC').trim().toUpperCase()));
}

export async function readDeck(code: string) {
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT deck_cards, card_data_version FROM decks WHERE deck_code=?', [code]);
  return rows.map(r => {
    const stored = parse(r.deck_cards);
    const regional = !Array.isArray(stored) && stored && isDeckEdition(stored.edition) && Array.isArray(stored.cards);
    return {
      card_data_version: Number(r.card_data_version),
      edition: (regional ? stored.edition : 'ja') as DeckEdition,
      deck_cards: JSON.stringify(regional ? stored.cards : stored),
    };
  });
}
function normalizeSearchText(value: string) {
  return value.normalize('NFKC').toLowerCase();
}

export async function searchCards(q: URLSearchParams, count: boolean, edition: DeckEdition = 'ja') {
  let cards = await catalog(edition);
  const filters = [['feature_value','feature_value'], ['character_name','character_name'], ['level','level'], ['round','level'], ['type','type_value']] as const;
  for (const [param, key] of filters) {
    const value = q.get(param);
    if (value && value !== 'none') cards = cards.filter(c => String(c[key]) === value);
  }
  const keyword = normalizeSearchText(q.get('keyword') ?? '').trim();
  if (keyword) {
    cards = cards.filter(card => normalizeSearchText([
      card.detail_name, card.code, card.effect, card.subtitle, card.character_name,
      card.flavor_text, card.pronunciation, card.management_number,
    ].join(' ')).includes(keyword));
  }
  cards.sort((a,b) => (a.code || '').localeCompare(b.code || '') || Number(a.id)-Number(b.id));
  const groups = new Map<string, CardDetail[]>();
  for (const card of cards) {
    const key = card.group_key || card.id;
    const group = groups.get(key) || [];
    group.push(card);
    groups.set(key, group);
  }
  if (q.get('group') === '0') {
    const expanded = cards.map(c => ({...c, artworks: groups.get(c.group_key || c.id)}));
    if (count) return [{total_count: expanded.length}];
    const offset = Math.max(0, Number(q.get('offset')) || 0);
    return expanded.slice(offset, offset + Math.min(100, Math.max(1, Number(q.get('per_page')) || 20)));
  }
  const grouped = [...groups.values()].map(artworks => ({ ...artworks[0], artworks }));
  if (count) return [{ total_count: grouped.length }];
  const offset = Math.max(0, Number(q.get('offset')) || 0), limit = Math.min(100, Math.max(1, Number(q.get('per_page')) || 20));
  return grouped.slice(offset, offset + limit);
}
export class DeckValidationError extends Error {}

export async function saveV2Deck(body: { deck_cards?: string; card_data_version?: number; edition?: DeckEdition }) {
  if (body.card_data_version !== 2) throw new Error('V2 required');
  const edition = body.edition ?? 'ja';
  if (!isDeckEdition(edition)) throw new Error('Invalid edition');
  const input = JSON.parse(body.deck_cards || 'null');
  if (!Array.isArray(input) || input.length > 50) throw new Error('Invalid deck');
  const all = new Map((await catalog(edition)).map(c => [c.id, c]));
  const seen = new Set<string>();
  const groups = new Map<string, {name: string; count: number; limit: number}>();
  let total = 0;
  const cards = input.map((v: {id: unknown; count: number}) => {
    const id = String(v.id), card = all.get(id);
    if (!card) throw new DeckValidationError(`Card artwork ID ${id} was not found in edition ${edition}.`);
    if (seen.has(id)) throw new DeckValidationError(`Combine entries for card artwork ID ${id} into one count.`);
    if (!Number.isInteger(v.count) || v.count < 1 || v.count > 50) throw new DeckValidationError(`Invalid count for card artwork ID ${id}.`);
    seen.add(id); total += v.count;
    const key = card.group_key!, prev = groups.get(key);
    groups.set(key, {name: card.detail_name, count: (prev?.count || 0) + v.count, limit: Math.min(prev?.limit ?? 50, card.limit_count ?? 4)});
    return {id, count:v.count};
  });
  if (total !== 50) throw new DeckValidationError(`A deck must contain 50 cards. Received ${total}.`);
  const overLimit = [...groups.values()].find(group => group.count > group.limit);
  if (overLimit) throw new DeckValidationError(`${overLimit.name} has ${overLimit.count} copies across artworks. The limit is ${overLimit.limit}.`);
  const code = randomBytes(8).toString('hex');
  await pool.execute('INSERT INTO decks (deck_code,deck_cards,card_data_version) VALUES (?,?,2)', [code, JSON.stringify(edition === 'ja' ? cards : {edition, cards})]);
  return [{deck_code:code}];
}

export async function legacyDetails(ids: string[]): Promise<Pick<CardDetail, 'id' | 'detail_name' | 'code'>[]> {
  if (!ids.length || ids.length > 100 || ids.some(id => !/^\d+$/.test(id))) return [];
  const [rows] = await pool.execute<RowDataPacket[]>(`SELECT id, detail_name, image_url, thumbnail_image_url, level, character_name, feature_value, type_value FROM cards WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
  return rows.map(r => ({ ...r, id: String(r.id), detail_name: r.detail_name }));
}
