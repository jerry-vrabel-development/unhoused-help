/**
 * The "Getting started" checklist on a new page owner's Home. Every step is worked out from
 * what's already on the page, so there's nothing extra to store. It shows until the
 * required steps are done; the optional one never holds it open.
 */

export interface FirstStepsInput {
  openNeeds: number;
  hasPicture: boolean;
  members: number;
  givingLinks: number;
}

export interface FirstStep {
  key: "needs" | "picture" | "supporter" | "give";
  label: string;
  hint: string;
  /** Path under the page, like "edit" or "about#avatar". */
  path: string;
  done: boolean;
  optional: boolean;
}

export function firstSteps(d: FirstStepsInput): FirstStep[] {
  return [
    {
      key: "needs",
      label: "Add what would help right now",
      hint: "Your needs, most important first. You can change them any time.",
      path: "edit",
      done: d.openNeeds > 0,
      optional: false,
    },
    {
      key: "picture",
      label: "Pick an avatar or add a photo",
      hint: "An avatar keeps you private. A photo lets people recognize you.",
      path: "about#avatar",
      done: d.hasPicture,
      optional: false,
    },
    {
      key: "supporter",
      label: "Get your first supporter",
      hint: "Share your page's link or print QR cards. People ask to join, and you approve them.",
      path: "card",
      done: d.members > 0,
      optional: false,
    },
    {
      key: "give",
      label: "Add a way to give money",
      hint: "Venmo, Cash App, GoFundMe or Stripe. Those services usually ask for ID and a bank account or card, so skip this until you have one.",
      path: "about#links",
      done: d.givingLinks > 0,
      optional: true,
    },
  ];
}

/** True while any required step is still to do. */
export function showFirstSteps(steps: readonly FirstStep[]): boolean {
  return steps.some((s) => !s.optional && !s.done);
}
