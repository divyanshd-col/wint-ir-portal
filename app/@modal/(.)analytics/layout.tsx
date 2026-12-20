import type { ReactNode } from 'react';
import RouteModal from '@/components/shell/RouteModal';

// The MCP tab opens as a popup over the current page; /analytics directly (or a refresh) is still the full page.
// The frame lives in the layout so it shows at once, while the content waits on the server (loading.tsx).
export default function AnalyticsPopupFrame({ children }: { children: ReactNode }) {
  return (
    <RouteModal label="MCP" size="narrow">
      {children}
    </RouteModal>
  );
}
