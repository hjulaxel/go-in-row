import { useEffect } from 'react';

const BASE_TITLE = 'Go in Row';

/** "Rules • Go in Row" while mounted; back to the plain title afterwards. */
export function usePageTitle(title: string | null | undefined): void {
  useEffect(() => {
    if (!title) return;
    document.title = `${title} • ${BASE_TITLE}`;
    return () => {
      document.title = BASE_TITLE;
    };
  }, [title]);
}
