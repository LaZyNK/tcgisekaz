-- The marketplace opens on "every active listing, cheapest first, 120 at most". Without an index in that order Postgres
-- had to read all active listings (and join their sellers and slabs) to find the 120 cheapest, so the default view got
-- slower with the size of the whole market. The existing (card_id, price) index still serves the per-card view.
create index market_listings_browse_idx on public.market_listings (price, created_at) where status = 'active';
