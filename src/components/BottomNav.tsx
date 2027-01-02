import { Link } from "@tanstack/react-router";
import { Library, LayoutGrid, Disc3, Sparkles, Settings } from "lucide-react";

import { useAppSettings } from "@/lib/app-settings";

const navItems = [
  { to: "/", label: "Library", Icon: Library, navKey: "library" as const },
  { to: "/chords", label: "Chords", Icon: LayoutGrid, navKey: "chords" as const },
  { to: "/improv", label: "Improv", Icon: Sparkles, navKey: null },
  { to: "/create", label: "Create", Icon: Disc3, navKey: "create" as const },
  { to: "/settings", label: "Settings", Icon: Settings, navKey: null },
] as const;

/**
 * Clean, modern bottom navigation bar following the 4 core sections,
 * dynamically obeying visibility flags configured from the Admin Console.
 */
export function BottomNav() {
  const { settings } = useAppSettings();
  const visibleItems = navItems.filter((item) =>
    item.navKey === null ? true : settings.navigation[item.navKey],
  );
  return (
    <nav
      aria-label="Primary navigation"
      className="fixed inset-x-0 bottom-0 z-50 border-t border-white/10 bg-background/90 shadow-2xl backdrop-blur-2xl lg:hidden"
    >
      <ul className="mx-auto flex max-w-2xl items-stretch justify-around px-2 py-1.5 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
        {visibleItems.map(({ to, label, Icon }) => (
          <li key={to} className="flex-1 text-center">
            <Link
              to={to}
              className="flex flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-medium text-muted-foreground transition-all duration-200 hover:text-foreground active:scale-95"
              activeOptions={{ exact: to === "/" }}
              activeProps={{ className: "text-primary font-semibold" }}
            >
              <div className="flex size-7 items-center justify-center rounded-lg transition-colors">
                <Icon className="size-5" strokeWidth={2.2} />
              </div>
              <span className="leading-tight tracking-tight">{label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
