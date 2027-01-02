import { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";

import { BottomNav } from "../components/BottomNav";
import { Toaster } from "../components/ui/sonner";
import { useAppSettings, AppSettingsProvider } from "../lib/app-settings";
import { AuthProvider, useAuth } from "../lib/auth";
import { AuthScreen } from "../components/AuthScreen";
import { WelcomeScreen } from "../components/WelcomeScreen";
import {
  AudioLines,
  Disc3,
  GraduationCap,
  Guitar,
  LayoutGrid,
  Library,
  ListMusic,
  LogOut,
  Mic,
  Music2,
  PenTool,
  Settings,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      },
      { title: "ChordLab — AI Chord & Lyric Sheets" },
      {
        name: "description",
        content:
          "Detect chords, key and tempo from any song, add Hinglish or Tanglish lyrics and export chord sheets.",
      },
      { name: "theme-color", content: "#1b1e26" },
      { property: "og:title", content: "ChordLab — AI Chord & Lyric Sheets" },
      {
        property: "og:description",
        content: "On-device chord detection with printable chord sheets.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700&family=JetBrains+Mono:wght@400;700&display=swap",
      },
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon" },
    ],
  }),
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <AppSettingsProvider>
          <AppFrame />
          <Toaster
            position="top-center"
            richColors
            offset="36px"
            mobileOffset="36px"
            className="z-[999999]"
          />
        </AppSettingsProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

function AppFrame() {
  const { settings, ready } = useAppSettings();
  const auth = useAuth();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [showWelcome, setShowWelcome] = useState(() => {
    try {
      return !sessionStorage.getItem("chordlab-welcome-shown");
    } catch {
      return true;
    }
  });
  const [welcomeMessage, setWelcomeMessage] = useState("Welcome to ChordLab Studio");

  useEffect(() => {
    const handleTriggerWelcome = (e: Event) => {
      const custom = e as CustomEvent<{ message?: string }>;
      setWelcomeMessage(custom.detail?.message || "Welcome to ChordLab");
      setShowWelcome(true);
    };
    window.addEventListener("chordlab:show-welcome", handleTriggerWelcome);
    return () => window.removeEventListener("chordlab:show-welcome", handleTriggerWelcome);
  }, []);

  const flags = settings.features;
  const unavailable =
    (pathname === "/analyze" &&
      (!flags.song_analysis ||
        (!flags.tensorflow_analysis && !flags.chordmini_analysis && !flags.local_analysis))) ||
    (pathname === "/create" && !settings.navigation.create) ||
    (pathname === "/live" && !flags.live_detection) ||
    (pathname === "/tuner" && !flags.tuner) ||
    (pathname === "/chords" && !flags.chord_diagrams) ||
    (pathname === "/" && !settings.navigation.library);

  const isPublicShare = pathname.startsWith("/share/");
  const isStageMode = pathname.startsWith("/perform/");
  const isMaintenanceBlocked =
    settings.content.maintenance_mode && auth.account?.role !== "admin" && !isPublicShare;

  const sidebarItems = [
    { to: "/", label: "Library", Icon: Library, show: settings.navigation.library },
    { to: "/analyze", label: "Analyze", Icon: AudioLines, show: settings.navigation.analyze },
    { to: "/chords", label: "Chords", Icon: LayoutGrid, show: settings.navigation.chords },
    { to: "/improv", label: "Improv", Icon: Sparkles, show: true },
    { to: "/learn", label: "Learn", Icon: GraduationCap, show: true },
    { to: "/compose", label: "Compose", Icon: PenTool, show: true },
    { to: "/setlists", label: "Setlists", Icon: ListMusic, show: true },
    { to: "/create", label: "Create", Icon: Disc3, show: settings.navigation.create },
    { to: "/live", label: "Live Mic", Icon: Mic, show: settings.navigation.live },
    { to: "/tuner", label: "Tuner", Icon: Guitar, show: settings.navigation.tuner },
    { to: "/settings", label: "Settings", Icon: Settings, show: true },
  ] as const;

  const announcementStyles: Record<string, string> = {
    info: "border-primary/30 bg-primary/15 text-foreground",
    warning: "border-amber-500/40 bg-amber-500/20 text-amber-100",
    success: "border-emerald-500/40 bg-emerald-500/20 text-emerald-100",
  };

  return (
    <>
      {showWelcome && settings.appearance.welcome_enabled && (
        <WelcomeScreen
          message={welcomeMessage}
          brandTitle={settings.appearance.welcome_title}
          brandSubtitle={settings.appearance.welcome_subtitle}
          onComplete={() => {
            try {
              sessionStorage.setItem("chordlab-welcome-shown", "true");
            } catch {
              // ignore
            }
            setShowWelcome(false);
          }}
        />
      )}

      {isPublicShare ? (
        <main id="main-content" className="min-h-screen w-full bg-background">
          <Outlet />
        </main>
      ) : auth.account ? (
        isStageMode ? (
          <main id="main-content" className="min-h-screen w-full bg-black">
            <Outlet />
          </main>
        ) : isMaintenanceBlocked ? (
          <div className="flex min-h-screen flex-col items-center justify-center bg-background px-6 text-center">
            <div className="panel max-w-md space-y-4 p-8">
              <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
                <ShieldCheck className="size-6" />
              </div>
              <h1 className="text-xl font-bold">{settings.appearance.app_name || "ChordLab"} Maintenance</h1>
              <p className="text-sm text-muted-foreground">{settings.content.maintenance_message}</p>
              <button
                type="button"
                onClick={() => void auth.signOut()}
                className="rounded-lg border border-border bg-surface-2 px-4 py-2 text-xs font-semibold hover:text-foreground"
              >
                Sign out
              </button>
            </div>
          </div>
        ) : (
        <div className={pathname === "/create" ? "flex h-dvh flex-col overflow-hidden" : "flex min-h-screen flex-col"}>
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[9999] focus:rounded-lg focus:bg-primary focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-primary-foreground"
          >
            Skip to content
          </a>
          {/* Top Application Bar with Brand and Top-Right Sign Out Button */}
          <header className="sticky top-0 z-40 flex shrink-0 items-center justify-between border-b border-white/5 bg-background/85 px-4 pt-[max(0.625rem,env(safe-area-inset-top,0px))] pb-2.5 backdrop-blur-xl">
            <div className="flex items-center gap-2">
              <Link to="/" className="flex items-center gap-2 transition hover:opacity-85">
                <div className="flex size-7 items-center justify-center rounded-lg bg-primary/20 text-primary shadow-sm shadow-primary/20">
                  <Music2 className="size-4" strokeWidth={2.5} />
                </div>
                <span className="font-semibold tracking-tight text-foreground">
                  {settings.appearance.app_name || "ChordLab"}
                </span>
              </Link>
              {auth.account?.role === "admin" && !auth.isOfflineGuest && (
                <a
                  href="/admin/index.html"
                  title="Open Admin Console"
                  className="flex items-center gap-1 rounded border border-primary/30 bg-primary/25 px-2 py-0.5 text-[10px] font-bold tracking-wider text-primary transition-colors hover:bg-primary/35 active:scale-95"
                >
                  <ShieldCheck className="size-3" />
                  ADMIN
                </a>
              )}
              {auth.isOfflineGuest && (
                <span className="rounded border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-amber-300">
                  OFFLINE
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <span className="hidden text-xs text-muted-foreground sm:inline-block max-w-[180px] truncate">
                {auth.isOfflineGuest ? "Local library" : auth.account?.email}
              </span>
              <button
                type="button"
                onClick={() => {
                  void auth.signOut();
                  toast.success(auth.isOfflineGuest ? "Sign in to access AI & cloud features" : "Signed out of ChordLab");
                }}
                title={auth.isOfflineGuest ? "Sign in" : "Sign out of ChordLab"}
                aria-label={auth.isOfflineGuest ? "Sign in" : "Sign out"}
                className="group flex size-8 items-center justify-center rounded-lg border border-white/10 bg-card/60 text-muted-foreground transition-all duration-200 hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-400 active:scale-95"
              >
                <LogOut className="size-4 transition-transform group-hover:translate-x-0.5" strokeWidth={2} />
              </button>
            </div>
          </header>

          <div className={pathname === "/create" ? "flex min-h-0 flex-1 overflow-hidden" : "flex flex-1"}>
            {/* Desktop Sidebar Navigation Rail (lg+) */}
            <aside
              aria-label="Workspace navigation"
              className="hidden lg:flex lg:w-56 lg:shrink-0 lg:flex-col lg:border-r lg:border-white/10 lg:bg-sidebar/70 lg:px-3 lg:py-4"
            >
              <nav className="sticky top-16 flex flex-col gap-1">
                {sidebarItems
                  .filter((it) => it.show)
                  .map(({ to, label, Icon }) => (
                    <Link
                      key={to}
                      to={to}
                      activeOptions={{ exact: to === "/" }}
                      activeProps={{
                        className: "bg-primary/15 text-primary border-primary/30 font-semibold",
                      }}
                      className="flex items-center gap-3 rounded-xl border border-transparent px-3 py-2 text-sm text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
                    >
                      <Icon className="size-4 shrink-0" strokeWidth={2} />
                      <span>{label}</span>
                    </Link>
                  ))}
              </nav>
            </aside>

            <main
              id="main-content"
              className={
                pathname === "/create"
                  ? "min-h-0 flex-1 overflow-hidden w-full pb-[calc(4.6rem+env(safe-area-inset-bottom,0px))] lg:pb-0"
                  : "min-h-screen min-w-0 flex-1 pb-24 lg:pb-10 w-full"
              }
            >
              {settings.content.announcement_enabled &&
                settings.content.announcement_text.trim() &&
                pathname !== "/create" && (
                  <div className="mx-auto w-full max-w-5xl px-4 pt-3">
                    <div
                      className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                        announcementStyles[settings.content.announcement_level] ?? announcementStyles["info"]
                      }`}
                    >
                      {settings.content.announcement_text}
                    </div>
                  </div>
                )}
              {ready && unavailable ? (
                <div className="mx-auto mt-20 max-w-md px-5 text-center">
                  <h1 className="text-xl font-semibold">This feature is temporarily unavailable</h1>
                  <p className="mt-2 text-sm text-muted-foreground">
                    An administrator has paused this part of the app.
                  </p>
                </div>
              ) : (
                <Outlet />
              )}
            </main>
          </div>
          <BottomNav />
        </div>
        )
      ) : auth.ready ? (
        <AuthScreen />
      ) : (
        <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-muted-foreground">
          <span className="size-6 animate-spin rounded-full border-2 border-primary border-r-transparent" />
          <p className="text-xs text-muted-foreground/80">Connecting to ChordLab...</p>
        </div>
      )}
    </>
  );
}
