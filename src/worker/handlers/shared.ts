/** Small pieces more than one handler uses. */

import { loadHome, teamWaiting } from "../home.js";
import { type OwnerTab, ownerNav } from "../nav.js";
import { type ThanksErrors, loadSentCards, renderThanksSection } from "../thanks.js";
import { type Env } from "../http.js";

/** The boxes above the editor form: support team, then "Say thank you". */
export async function ownerBoxes(
  env: Env,
  data: { profileId: string; slug: string; stored: readonly { id: string; label: string }[] },
  thanks: {
    justSent?: boolean;
    values?: { name: string; email: string; needId: string; note: string; markDone: boolean };
    errors?: ThanksErrors;
  },
) {
  return renderThanksSection({
    slug: data.slug,
    needs: data.stored.map((n) => ({ id: n.id, label: n.label })),
    sent: await loadSentCards(env.DB, data.profileId),
    ...thanks,
  });
}

/** The owner's tabs, with the count of things waiting on the Team tab. */
export async function ownerTabs(env: Env, profileId: string, slug: string, current: OwnerTab) {
  const data = await loadHome(env.DB, profileId);
  return ownerNav(
    slug,
    current,
    data === null ? 0 : teamWaiting(data),
    data === null ? 0 : data.unread,
  );
}

/** A random number in [0, 1) for drawing cards. */
export const roll = (): number => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) / 2 ** 32;
