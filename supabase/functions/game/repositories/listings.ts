import type { Db } from "../core/db.ts";
import { isUuid } from "../utils/validation.ts";
import type { ListingStatus } from "../domain/enums.ts";
import type { Slab } from "../domain/types.ts";
import { toSlab } from "./slabs.ts";

export interface Listing {
  id: string;
  sellerId: string;
  sellerName: string;
  cardId: string;
  /** Set for graded cards, null for normal cards. */
  slab: Slab | null;
  price: number;
  status: ListingStatus;
  createdAt: Date;
}

type ListingRow = Omit<Listing, "slab"> & {
  slabId: string | null; uid: string | null; grade: number | null; blackLabel: boolean | null;
  centering: number | null; corners: number | null; edges: number | null; surface: number | null; quality: number | null;
};

const COLUMNS = `l.id, l.seller_id, p.username as seller_name, l.card_id, l.price, l.status, l.created_at,
  s.id as slab_id, s.uid, s.grade, s.black_label, s.centering, s.corners, s.edges, s.surface, s.quality`;

const listings = (db: Db) => db`
  select ${db.unsafe(COLUMNS)}
  from market_listings l
  join players p on p.id = l.seller_id
  left join slabs s on s.id = l.slab_id`;

function toListing(r: ListingRow): Listing {
  const slab = r.slabId
    ? toSlab({ id: r.slabId, uid: r.uid!, cardId: r.cardId, grade: r.grade!, blackLabel: r.blackLabel!,
               centering: r.centering!, corners: r.corners!, edges: r.edges!, surface: r.surface!, quality: r.quality! })
    : null;
  return { id: r.id, sellerId: r.sellerId, sellerName: r.sellerName, cardId: r.cardId, slab, price: r.price, status: r.status, createdAt: r.createdAt };
}


export async function findListing(db: Db, id: string): Promise<Listing | null> {
  if (!isUuid(id)) return null;
  const [row] = await db<ListingRow[]>`${listings(db)} where l.id = ${id}`;
  return row ? toListing(row) : null;
}

export async function countActive(db: Db, sellerId: string): Promise<number> {
  const [{ n }] = await db<{ n: number }[]>`select count(*)::int as n from market_listings where seller_id = ${sellerId} and status = 'active'`;
  return n;
}

/** One listing per copy of a normal card, or one for a slab. */
export async function createListings(db: Db, sellerId: string, cardId: string, slabId: string | null, price: number, copies = 1): Promise<void> {
  await db`
    insert into market_listings (seller_id, card_id, slab_id, price)
    select ${sellerId}, ${cardId}, ${slabId}, ${price} from generate_series(1, ${copies})`;
}

export async function setListingStatus(db: Db, id: string, from: ListingStatus, to: ListingStatus, buyerId: string | null = null): Promise<boolean> {
  const rows = await db`
    update market_listings set status = ${to}, buyer_id = ${buyerId}, sold_at = case when ${to} = 'sold' then now() end
    where id = ${id} and status = ${from} returning 1`;
  return rows.length > 0;
}

export interface BrowseFilter {
  cardId?: string;
  kind?: "card" | "slab";
}

const matches = (f: BrowseFilter) => (l: Listing) =>
  (!f.cardId || l.cardId === f.cardId) && (!f.kind || (f.kind === "slab") === (l.slab !== null));

const byPrice = (a: Listing, b: Listing) => a.price - b.price || a.createdAt.getTime() - b.createdAt.getTime();

/**
 * Other players' active listings, cheapest first. The page is cut out of market_listings before sellers and slabs are
 * joined: joining first made Postgres read every active listing, player and slab to keep 120 of them, so the default
 * view got slower with the size of the whole market (see market_listings_browse_idx).
 */
export async function browseOthers(db: Db, playerId: string, filter: BrowseFilter, limit: number): Promise<Listing[]> {
  const rows = await db<ListingRow[]>`
    select ${db.unsafe(COLUMNS)}
    from (
      select id, seller_id, card_id, slab_id, price, status, created_at from market_listings
      where status = 'active' and seller_id <> ${playerId} ${filter.cardId ? db`and card_id = ${filter.cardId}` : db``}
        ${filter.kind ? db`and slab_id is ${filter.kind === "card" ? db`null` : db`not null`}` : db``}
      order by price, created_at limit ${limit}
    ) l
    join players p on p.id = l.seller_id
    left join slabs s on s.id = l.slab_id`;
  return rows.map(toListing).sort(byPrice);
}

export async function activeOfSeller(db: Db, sellerId: string): Promise<Listing[]> {
  const rows = await db<ListingRow[]>`${listings(db)} where l.status = 'active' and l.seller_id = ${sellerId}`;
  return rows.map(toListing).sort(byPrice);
}

export const filterListings = (all: Listing[], filter: BrowseFilter): Listing[] => all.filter(matches(filter));
