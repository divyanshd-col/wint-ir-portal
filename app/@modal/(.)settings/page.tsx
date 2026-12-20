import RouteModal from '@/components/shell/RouteModal';
import SettingsPageContent from '@/components/settings/SettingsPageContent';

// Opening Settings from anywhere in the app (the top bar gear) shows it full screen over the current page,
// so "Back to app" returns to that page as it was left.
// Visiting /settings directly, or refreshing, still gives the full page (app/settings/page.tsx).
export default function SettingsPopup() {
  return (
    <RouteModal label="Settings">
      <SettingsPageContent inModal />
    </RouteModal>
  );
}
