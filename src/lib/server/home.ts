import "server-only";

// Who is who on the phone's Today screen (SPEC §15.26): the login's view and the team name it stands for.
import { db } from "@/lib/db";
import { HOME_VIEWS_KEY, homeViewOf, parseHomeViews, type HomeInfo } from "@/lib/domain/home";
import type { Me } from "@/lib/domain/types";

export async function loadHome(me: Me): Promise<HomeInfo> {
  const [user, setting] = await Promise.all([
    db.user.findUnique({ where: { id: me.id }, select: { teamMember: { select: { name: true } } } }),
    db.appSetting.findUnique({ where: { key: HOME_VIEWS_KEY }, select: { value: true } }),
  ]);
  return { view: homeViewOf(parseHomeViews(setting?.value), me.id), person: user?.teamMember?.name ?? null };
}
