import type { Db } from "../core/db.ts";
import { TRADE_PROFILE_SLAB_LIMIT } from "../config/social.ts";
import type { ProfileRecord } from "../repositories/profiles.ts";
import { getCollection } from "../repositories/collection.ts";
import { listOwned } from "../repositories/slabs.ts";

/** Public profile as the browser reads it (snake_case, like the public_profiles view). */
export function profileView(p: ProfileRecord) {
  return {
    username: p.username, level: p.level, score: p.score, unique_cards: p.uniqueCards, total_cards: p.totalCards,
    graded_count: p.gradedCount, best_grade: p.bestGrade, graded_pairs: p.gradedPairs, complete_cards: p.completeCards,
    title: p.title, banner: p.banner, frame: p.frame, bio: p.bio, avatar_url: p.avatarUrl, showcase: p.showcase, is_public: p.isPublic,
    name_changed_at: p.usernameChangedAt,
  };
}

/** Adds what another player needs to build a trade proposal: the collection and the graded cards. */
export async function profileWithInventory(db: Db, p: ProfileRecord) {
  const [collection, slabs] = await Promise.all([getCollection(db, p.id), listOwned(db, p.id, TRADE_PROFILE_SLAB_LIMIT)]);
  return {
    ...profileView(p),
    collection,
    slabs: slabs.map((s) => ({ uid: s.uid, cardId: s.cardId, grade: s.grade, isBlackLabel: s.isBlackLabel })),
  };
}
