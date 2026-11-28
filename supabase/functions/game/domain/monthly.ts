import { MONTHLY_REWARDS } from "../config/social.ts";

export const rewardForRank = (rank: number) => MONTHLY_REWARDS.find((tier) => rank <= tier.maxRank);
export const championTitleId = (month: string) => `title:champ-${month.slice(0, 7)}`;
export const championTitleLabel = (month: string) => `Maître gradeur ${month.slice(0, 7)}`;
