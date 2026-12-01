// Mirrors of the Postgres enums (see the relational_model migration). Keep both sides in sync.

export const RARITIES = ["C", "UC", "R", "UR", "SEC", "VAR"] as const;
export type Rarity = (typeof RARITIES)[number];

export const COSMETIC_SLOTS = ["frame", "cardback", "banner", "title", "sleeve"] as const;
export type CosmeticSlot = (typeof COSMETIC_SLOTS)[number];
export type CosmeticOrigin = "shop" | "achievement" | "monthly_champion";
export type Currency = "coins" | "gems";

export type BonusKind = "discord_login" | "server_join";

/** Set by hand in the Supabase dashboard: no action can grant it (see the player_role migration). */
export type PlayerRole = "user" | "admin";

export const GAME_MODES = ["pixel", "zoom"] as const;
export type GameMode = (typeof GAME_MODES)[number];

export type QuestPeriod = "daily" | "weekly";
export type QuestMetric = "packs" | "grades" | "wins" | "recycled" | "discoveries" | "daily" | "deals";

export type TradeStatus = "pending" | "accepted" | "declined" | "cancelled" | "expired";
export type TradeSide = "offer" | "want";
export type ListingStatus = "active" | "sold" | "cancelled";
export type NotificationKind = "trade_accepted" | "trade_declined" | "listing_sold";
