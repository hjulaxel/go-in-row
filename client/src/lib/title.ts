/**
 * Tab titles: "Rules · Go in Row". One separator everywhere (the game page
 * builds its own "Your turn · vs bob · Go in Row" with the same one).
 */
import { useEffect } from 'react';

export const SITE_TITLE = 'Go in Row';

export function pageTitle(title: string): string {
  return `${title} · ${SITE_TITLE}`;
}

/** Sets the tab title while mounted (nothing for an empty title); back to the site title afterwards. */
export function usePageTitle(title: string | null | undefined): void {
  useEffect(() => {
    if (!title) return;
    document.title = pageTitle(title);
    return () => {
      document.title = SITE_TITLE;
    };
  }, [title]);
}
