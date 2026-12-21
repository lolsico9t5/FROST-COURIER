import { useEffect, useState } from "react";
import { api, remaining, type Impact, type ShelterNeed } from "../../api";
import { CATEGORY_ICON, Icon } from "../../components/Icon";
import { PriorityPill, Steps, VerifiedBadge } from "../../components/status";
import { ThemeToggle } from "../../components/ThemeToggle";
import { href } from "../../lib/router";

const STEPS = [
  { icon: "pin", title: "List and pin", body: "Tell us what you're giving and drop a pin where it can be collected. It takes about a minute." },
  { icon: "pickups", title: "A volunteer picks it up", body: "A checked volunteer near you takes the pickup, agrees a time with you and collects it from your door." },
  { icon: "verified", title: "Verified handover", body: "The shelter confirms it received your items, and you see the handover in your dashboard." },
];

const ROLES = [
  { key: "D", title: "Donors", icon: "gift", body: "List blankets, jackets and winter kits, choose a shelter or let us match you, and follow every step to the handover.", cta: "Donate blankets", to: href("signup", { role: "DONOR" }) },
  { key: "V", title: "Volunteers", icon: "pickups", body: "Pick up donations near you at a time that suits you and deliver them to the shelter that asked for them.", cta: "Join as volunteer", to: href("signup", { role: "VOLUNTEER" }) },
  { key: "S", title: "Shelters and NGOs", icon: "shelter", body: "Post what your residents need, with a priority, and confirm each delivery when it arrives.", cta: "Register a shelter", to: href("signup", { role: "SHELTER" }) },
  { key: "A", title: "Admins", icon: "shield", body: "Check every new account and its proof, match donations to needs and keep an eye on pickups across the city.", cta: "Admin sign in", to: href("signin") },
];

export function Home() {
  const [impact, setImpact] = useState<Impact | null>(null);
  const [needs, setNeeds] = useState<ShelterNeed[] | null>(null);

  useEffect(() => {
    api.impact().then(setImpact).catch(() => setImpact({ delivered: 0, verifiedShelters: 0, activeVolunteers: 0 }));
    api.publicNeeds().then(setNeeds).catch(() => setNeeds([]));
  }, []);

  const top = (needs ?? [])
    .filter((n) => remaining(n) > 0)
    .sort((a, b) => (a.priority === b.priority ? remaining(b) - remaining(a) : a.priority === "HIGH" ? -1 : b.priority === "HIGH" ? 1 : a.priority === "MEDIUM" ? -1 : 1))
    .slice(0, 3);

  return (
    <div className="public">
      <header className="public-bar">
        <a className="brand" href={href("home")} aria-label="Blanket Run home">
          <span className="app-mark small">
            <Icon name="blanket" size={19} />
          </span>
          <span className="brand-text">Blanket Run</span>
        </a>
        <nav className="public-links" aria-label="Sections">
          <a href="#how" onClick={(e) => scrollTo(e, "how")}>How it works</a>
          <a href="#ngos" onClick={(e) => scrollTo(e, "ngos")}>Shelters</a>
          <a href="#roles" onClick={(e) => scrollTo(e, "roles")}>Get involved</a>
        </nav>
        <div className="public-actions">
          <ThemeToggle />
          <a className="btn btn-gray btn-small" href={href("signin")}>
            Sign in
          </a>
          <a className="btn btn-filled btn-small hide-phone" href={href("signup")}>
            Get started
          </a>
        </div>
      </header>

      <section className="hero">
        <div className="hero-text">
          <span className="eyebrow">
            <Icon name="kit" size={15} />
            Madurai winter drive
          </span>
          <h1>Warm blankets, from your door to someone who needs one tonight.</h1>
          <p className="lede">Blanket Run connects people who have blankets and winter clothes to give with volunteers who collect them and verified shelters that need them. You can follow every donation to the handover.</p>
          <div className="hero-ctas">
            <a className="btn btn-filled btn-large" href={href("signup", { role: "DONOR" })}>
              <Icon name="gift" size={18} />
              Donate blankets
            </a>
            <a className="btn btn-gray btn-large" href="#ngos" onClick={(e) => scrollTo(e, "ngos")}>
              <Icon name="verified" size={18} />
              Find verified NGOs
            </a>
          </div>
          <a className="link hero-join" href={href("signup", { role: "VOLUNTEER" })}>
            Join as a volunteer or shelter
            <Icon name="arrow" size={16} />
          </a>
        </div>

        <div className="hero-art" aria-hidden="true">
          <div className="hero-card">
            <div className="hero-card-top">
              <span className="glyph tone-blue-bg">
                <Icon name="blanket" size={20} />
              </span>
              <span>
                <strong>8 blankets</strong>
                <small>Anna Nagar to Riverside Family Shelter</small>
              </span>
            </div>
            <Steps status="PICKED_UP" />
            <div className="hero-card-foot">
              <span className="avatar small">MK</span>
              <span>Meera is on her way to the shelter</span>
            </div>
          </div>
          <div className="hero-card hero-card-back">
            <div className="hero-card-top">
              <span className="glyph tone-orange-bg">
                <Icon name="shelter" size={20} />
              </span>
              <span>
                <strong>Hope Night Shelter</strong>
                <small>Needs 22 more blankets</small>
              </span>
            </div>
            <span className="progress">
              <span style={{ width: "45%" }} />
            </span>
          </div>
        </div>
      </section>

      <section className="impact" aria-label="Impact so far">
        {[
          { label: "Donations delivered", value: impact?.delivered, icon: "delivered" },
          { label: "Verified shelters", value: impact?.verifiedShelters, icon: "verified" },
          { label: "Active volunteers", value: impact?.activeVolunteers, icon: "users" },
        ].map((s) => (
          <div className="impact-item" key={s.label}>
            <span className="stat-chip">
              <Icon name={s.icon} size={18} />
            </span>
            <strong>{s.value ?? <span className="sk sk-line" style={{ width: 40, display: "inline-block" }} />}</strong>
            <span>{s.label}</span>
          </div>
        ))}
      </section>

      <section className="public-section" id="how">
        <div className="section-intro">
          <span className="eyebrow">How it works</span>
          <h2>Three steps from your cupboard to a warm bed</h2>
        </div>
        <ol className="how">
          {STEPS.map((s, i) => (
            <li key={s.title} className="how-step" style={{ ["--i" as string]: i }}>
              <span className="how-num">{i + 1}</span>
              <span className="stat-chip">
                <Icon name={s.icon} size={20} />
              </span>
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="public-section" id="ngos">
        <div className="section-intro row-intro">
          <div>
            <span className="eyebrow">Needed now</span>
            <h2>Shelters asking for help this week</h2>
          </div>
          <a className="btn btn-gray" href={href("signup", { role: "DONOR" })}>
            See every shelter
          </a>
        </div>
        <div className="ngo-grid">
          {needs === null
            ? [0, 1, 2].map((i) => <div className="ngo-card skeleton" key={i} style={{ height: 180 }} />)
            : top.map((n) => (
                <article className="ngo-card" key={n.id}>
                  <div className="ngo-top">
                    <span className="glyph tone-blue-bg">
                      <Icon name={CATEGORY_ICON[n.category] ?? "stock"} size={20} />
                    </span>
                    <PriorityPill priority={n.priority} small />
                  </div>
                  <h3>
                    {n.shelterName} {n.isVerifiedNGO && <VerifiedBadge small />}
                  </h3>
                  <p className="muted">
                    <Icon name="pin" size={14} /> {n.locationText}
                  </p>
                  <div className="progress-top">
                    <span>{n.category}</span>
                    <span>
                      {n.quantityFulfilled} of {n.quantityNeeded}
                    </span>
                  </div>
                  <span className="progress">
                    <span style={{ width: `${Math.round((n.quantityFulfilled / n.quantityNeeded) * 100)}%` }} />
                  </span>
                  <a className="btn btn-tinted btn-small" href={href("signup", { role: "DONOR" })}>
                    Donate to this need
                  </a>
                </article>
              ))}
        </div>
      </section>

      <section className="public-section" id="roles">
        <div className="section-intro">
          <span className="eyebrow">Get involved</span>
          <h2>Four ways to be part of Blanket Run</h2>
        </div>
        <div className="role-grid">
          {ROLES.map((r) => (
            <article className="role-card" key={r.key}>
              <span className="role-key">{r.key}</span>
              <span className="stat-chip">
                <Icon name={r.icon} size={20} />
              </span>
              <h3>{r.title}</h3>
              <p>{r.body}</p>
              <a className="link" href={r.to}>
                {r.cta}
                <Icon name="arrow" size={16} />
              </a>
            </article>
          ))}
        </div>
      </section>

      <section className="public-cta">
        <h2>Have a spare blanket? Someone needs it tonight.</h2>
        <a className="btn btn-filled btn-large" href={href("signup", { role: "DONOR" })}>
          Start a donation
        </a>
      </section>

      <footer className="public-foot">
        <span>Blanket Run · built for the AWS Amplify hackathon</span>
        <span>
          Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors
        </span>
      </footer>
    </div>
  );
}

function scrollTo(e: React.MouseEvent, id: string) {
  e.preventDefault();
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}
