-- Drops the tables kept by 20261129000000_relational_model.sql after the data was migrated.
-- Apply it once the migrated data has been checked in production: this cannot be undone.
drop table public.legacy_saves, public.legacy_profiles, public.legacy_bonus_claims, public.legacy_trades,
           public.legacy_market_listings, public.legacy_deliveries, public.legacy_monthly_stats;
