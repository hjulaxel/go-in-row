/** The gold OG tag after a founder's name (PublicUser.isFounder). */
export const FOUNDER_TITLE = 'Founder: one of the first players of Go in Row';

export function FounderBadge() {
  return (
    <span className="badge badge-founder" title={FOUNDER_TITLE}>
      OG
    </span>
  );
}
