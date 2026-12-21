import { useEffect, useState, type ComponentType } from "react";
import { api, ROLE_LABEL, type Role } from "./api";
import { useSession } from "./auth/session";
import { DemoPanel } from "./components/DemoPanel";
import { DonorNotificationsBell } from "./components/DonorNotificationsBell";
import { Icon } from "./components/Icon";
import { RoleBadge } from "./components/status";
import { ThemeToggle } from "./components/ThemeToggle";
import { initials } from "./lib/format";
import { HOME, href, navigate, useLocation, type AppRoute, type Route } from "./lib/router";
import { AdminDashboard } from "./pages/admin/AdminDashboard";
import { AdminDonations } from "./pages/admin/AdminDonations";
import { AdminNeeds } from "./pages/admin/AdminNeeds";
import { AdminPickups } from "./pages/admin/AdminPickups";
import { UsersApprovals } from "./pages/admin/UsersApprovals";
import { Forgot, SignIn, SignUp, Verify } from "./pages/auth/Auth";
import { DonorDashboard } from "./pages/donor/DonorDashboard";
import { FindNgo } from "./pages/donor/FindNgo";
import { Matches } from "./pages/donor/Matches";
import { MyDonations } from "./pages/donor/MyDonations";
import { Profile } from "./pages/Profile";
import { Home } from "./pages/public/Home";
import { Incoming } from "./pages/shelter/Incoming";
import { ShelterNeeds } from "./pages/shelter/ShelterNeeds";
import { VolunteerPickups } from "./pages/volunteer/VolunteerPickups";
import { VolunteerShelters } from "./pages/volunteer/VolunteerShelters";
import { VolunteerStock } from "./pages/volunteer/VolunteerStock";

interface NavItem {
  route: AppRoute;
  label: string;
  icon: string;
}

const NAV: Record<Role, NavItem[]> = {
  DONOR: [
    { route: "donor", label: "Dashboard", icon: "dashboard" },
    { route: "donor-donations", label: "My donations", icon: "gift" },
    { route: "donor-find", label: "Find NGO", icon: "search" },
    { route: "donor-matches", label: "Matches & pickup", icon: "route" },
    { route: "profile", label: "Profile", icon: "person" },
  ],
  VOLUNTEER: [
    { route: "vol-stock", label: "Stock", icon: "stock" },
    { route: "vol-pickups", label: "My pickups", icon: "pickups" },
    { route: "vol-shelters", label: "Shelters", icon: "shelter" },
    { route: "profile", label: "Profile", icon: "person" },
  ],
  SHELTER: [
    { route: "shelter-needs", label: "Needs", icon: "needs" },
    { route: "shelter-incoming", label: "Incoming", icon: "inbox" },
    { route: "profile", label: "Profile", icon: "person" },
  ],
  ADMIN: [
    { route: "admin", label: "Dashboard", icon: "dashboard" },
    { route: "admin-users", label: "Users & approvals", icon: "users" },
    { route: "admin-donations", label: "Donations", icon: "stock" },
    { route: "admin-needs", label: "Needs", icon: "needs" },
    { route: "admin-pickups", label: "Pickups", icon: "pickups" },
    { route: "profile", label: "Profile", icon: "person" },
  ],
};

const SCREENS: Record<AppRoute, ComponentType> = {
  donor: DonorDashboard,
  "donor-donations": MyDonations,
  "donor-find": FindNgo,
  "donor-matches": Matches,
  "vol-stock": VolunteerStock,
  "vol-pickups": VolunteerPickups,
  "vol-shelters": VolunteerShelters,
  "shelter-needs": ShelterNeeds,
  "shelter-incoming": Incoming,
  admin: AdminDashboard,
  "admin-users": UsersApprovals,
  "admin-donations": AdminDonations,
  "admin-needs": AdminNeeds,
  "admin-pickups": AdminPickups,
  profile: Profile,
};

const PORTAL: Record<Role, string> = { DONOR: "Donor portal", VOLUNTEER: "Volunteer portal", SHELTER: "Shelter portal", ADMIN: "Admin console" };

function allowed(route: AppRoute, role: Role) {
  return route === "profile" || NAV[role].some((n) => n.route === route);
}

export function App() {
  const { user, ready, signOut } = useSession();
  const loc = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    window.scrollTo(0, 0);
    setMenuOpen(false);
  }, [loc.route]);

  if (!ready) {
    return (
      <div className="splash" role="status" aria-label="Loading Blanket Run">
        <span className="app-mark">
          <Icon name="blanket" size={30} />
        </span>
      </div>
    );
  }

  const route: Route = loc.route ?? (user ? HOME[user.role] : "home");

  if (!user) {
    const pub = { home: Home, signin: SignIn, signup: SignUp, verify: Verify, forgot: Forgot } as Record<string, ComponentType>;
    const Screen = pub[route] ?? SignIn;
    return (
      <>
        <div className="route" key={route}>
          <Screen />
        </div>
        {api.mode === "demo" && <DemoPanel />}
      </>
    );
  }

  const appRoute: AppRoute = (["home", "signin", "signup", "verify", "forgot"] as string[]).includes(route) ? HOME[user.role] : (route as AppRoute);
  if (appRoute !== route) {
    navigate(appRoute);
  }
  const nav = NAV[user.role];
  const ok = allowed(appRoute, user.role);
  const Screen = SCREENS[ok ? appRoute : HOME[user.role]];
  const current = nav.find((n) => n.route === appRoute);
  const pending = user.role !== "ADMIN" && user.approvalStatus === "PENDING";

  return (
    <div className={`app${menuOpen ? " menu-open" : ""}`}>
      <aside className="sidebar" aria-label="Main navigation">
        <a className="brand" href={href(HOME[user.role])} aria-label="Blanket Run home">
          <span className="app-mark small">
            <Icon name="blanket" size={19} />
          </span>
          <span className="brand-text">Blanket Run</span>
        </a>

        <div className="who">
          <span className="avatar">{initials(user.name)}</span>
          <span className="who-text">
            <strong>{user.organizationName && user.role === "SHELTER" ? user.organizationName : user.name}</strong>
            <span>{user.email}</span>
          </span>
        </div>

        <nav className="side-nav">
          <span className="side-label">{PORTAL[user.role]}</span>
          {nav.map((n) => (
            <a key={n.route} href={href(n.route)} className={`side-link${appRoute === n.route ? " active" : ""}`} aria-current={appRoute === n.route ? "page" : undefined}>
              <Icon name={n.icon} size={18} />
              <span>{n.label}</span>
            </a>
          ))}
        </nav>

        <div className="side-foot">
          <div className="side-row">
            <span>Dark mode</span>
            <ThemeToggle />
          </div>
          <button className="side-link" onClick={() => signOut()}>
            <Icon name="signout" size={18} />
            <span>Sign out</span>
          </button>
          <span className={`mode-badge mode-${api.mode}`}>
            {api.mode === "express" ? "Live · Express + DynamoDB" : api.mode === "live" ? "Live · AWS Amplify" : "Demo mode · sample data"}
          </span>
        </div>
      </aside>
      <button className="scrim" aria-label="Close menu" onClick={() => setMenuOpen(false)} tabIndex={menuOpen ? 0 : -1} />

      <div className="main">
        <header className="appbar">
          <button className="round-btn menu-btn" aria-label="Open menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
            <Icon name="menu" size={20} />
          </button>
          <nav className="crumbs" aria-label="Breadcrumb">
            <ol>
              <li>
                <a href={href(HOME[user.role])}>{PORTAL[user.role]}</a>
              </li>
              {current && current.route !== HOME[user.role] && <li aria-current="page">{current.label}</li>}
              {!current && appRoute === "profile" && <li aria-current="page">Profile</li>}
            </ol>
          </nav>
          <div className="appbar-right">
            {user.role === "DONOR" && <DonorNotificationsBell />}
            <RoleBadge role={user.role} />
            <a className="avatar-link" href={href("profile")} title={`${user.name}, ${ROLE_LABEL[user.role]}`} aria-label="Your profile">
              <span className="avatar">{initials(user.name)}</span>
            </a>
          </div>
        </header>

        {pending && (
          <div className="approval-banner" role="status">
            <Icon name="hourglass" size={20} />
            <div>
              <strong>Your {ROLE_LABEL[user.role].toLowerCase()} account is waiting for approval.</strong>
              <p>You can look around and finish your profile. An admin checks every new account, usually within a day, and then you can {user.role === "DONOR" ? "list donations" : user.role === "VOLUNTEER" ? "take pickups" : "post needs"}.</p>
            </div>
            {!user.proofKey && user.role !== "DONOR" && (
              <a className="btn btn-tinted btn-small" href={href("profile")}>
                Add proof
              </a>
            )}
          </div>
        )}

        <main className="content" id="main">
          <div className="route" key={appRoute + user.role}>
            <Screen />
          </div>
        </main>
      </div>

      {api.mode === "demo" && <DemoPanel />}
    </div>
  );
}
