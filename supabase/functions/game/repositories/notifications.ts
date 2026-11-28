import type { Db } from "../core/db.ts";
import type { NotificationKind } from "../domain/enums.ts";
import type { NotificationRecord } from "../domain/notifications.ts";

export async function pushNotification(db: Db, n: { playerId: string; kind: NotificationKind; counterpartId: string; cardId?: string; amount?: number }): Promise<void> {
  await db`
    insert into notifications (player_id, kind, counterpart_id, card_id, amount)
    values (${n.playerId}, ${n.kind}, ${n.counterpartId}, ${n.cardId ?? null}, ${n.amount ?? null})`;
}

/** Returns the pending notifications, oldest first, and deletes them. */
export async function takeNotifications(db: Db, playerId: string): Promise<NotificationRecord[]> {
  return await db<NotificationRecord[]>`
    with taken as (delete from notifications where player_id = ${playerId} returning *)
    select t.kind, p.username as counterpart_name, t.card_id, t.amount
    from taken t left join players p on p.id = t.counterpart_id
    order by t.created_at`;
}
