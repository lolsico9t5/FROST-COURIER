import { useState, type FormEvent, type ReactNode } from "react";
import { api, ApiError, ROLE_LABEL, type Role } from "../../api";
import { DEMO_PASSWORD, QUICK_ACCOUNTS } from "../../api/seed";
import { useSession } from "../../auth/session";
import { TextField } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { ThemeToggle } from "../../components/ThemeToggle";
import { useToast } from "../../components/Toast";
import { Button } from "../../components/ui";
import { HOME, href, navigate, useLocation } from "../../lib/router";

const CODE_KEY = "blanketrun.demo.code";

function AuthShell({ title, sub, children, foot }: { title: string; sub?: ReactNode; children: ReactNode; foot?: ReactNode }) {
  return (
    <div className="auth">
      <aside className="auth-side">
        <a className="brand" href={href("home")}>
          <span className="app-mark small">
            <Icon name="blanket" size={19} />
          </span>
          <span className="brand-text">Blanket Run</span>
        </a>
        <div className="auth-quote">
          <h2>Every blanket goes to a verified shelter, and you can follow it there.</h2>
          <ul>
            <li>
              <Icon name="verified" size={18} /> Every volunteer and shelter is checked by an admin
            </li>
            <li>
              <Icon name="route" size={18} /> Live progress from pickup to handover
            </li>
            <li>
              <Icon name="lock" size={18} /> Your address is only shared with your volunteer
            </li>
          </ul>
        </div>
        <span className="auth-small">
          {api.mode === "live"
            ? "Secured by Amazon Cognito"
            : api.mode === "express"
              ? "Connected to FrostCourier Express API"
              : "Demo mode: sample accounts, nothing leaves this browser"}
        </span>
      </aside>
      <main className="auth-main">
        <div className="auth-top">
          <a className="link" href={href("home")}>
            <Icon name="back" size={16} /> Home
          </a>
          <ThemeToggle />
        </div>
        <div className="auth-card">
          <h1>{title}</h1>
          {sub && <p className="auth-sub">{sub}</p>}
          {children}
        </div>
        {foot && <p className="auth-foot">{foot}</p>}
      </main>
    </div>
  );
}

function Banner({ tone = "orange", icon = "alert", title, children }: { tone?: string; icon?: string; title: string; children?: ReactNode }) {
  return (
    <div className={`callout tone-${tone}`} role="alert">
      <Icon name={icon} size={20} />
      <div>
        <strong>{title}</strong>
        {children && <p>{children}</p>}
      </div>
    </div>
  );
}

const RULES = [
  { test: (p: string) => p.length >= 8, label: "8 or more characters" },
  { test: (p: string) => /[a-z]/.test(p) && /[A-Z]/.test(p), label: "Upper and lower case letters" },
  { test: (p: string) => /\d/.test(p), label: "A number" },
  { test: (p: string) => /[^A-Za-z0-9]/.test(p), label: "A symbol, like ! or #" },
];

function PasswordRules({ value }: { value: string }) {
  return (
    <ul className="pw-rules" aria-label="Password rules">
      {RULES.map((r) => {
        const ok = r.test(value);
        return (
          <li key={r.label} className={ok ? "ok" : ""}>
            <Icon name={ok ? "check-circle" : "alert"} size={14} />
            {r.label}
          </li>
        );
      })}
    </ul>
  );
}

const strong = (p: string) => RULES.every((r) => r.test(p));

function DemoCode() {
  const c = sessionStorage.getItem(CODE_KEY);
  if (api.mode !== "demo" || !c) return null;
  return (
    <div className="demo-code" role="status">
      <Icon name="mail" size={18} />
      <span>
        Demo mode has no real email. Your code is <strong>{c}</strong>
      </span>
    </div>
  );
}

function remember(code?: string) {
  if (code) sessionStorage.setItem(CODE_KEY, code);
}

export function SignIn() {
  const { params } = useLocation();
  const { signIn } = useSession();
  const toast = useToast();
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const [fieldErr, setFieldErr] = useState<{ email?: string; password?: string }>({});

  async function go(e?: string, p?: string) {
    const em = e ?? email;
    const pw = p ?? password;
    const fe: typeof fieldErr = {};
    if (!/^\S+@\S+\.\S+$/.test(em)) fe.email = "Enter the email you signed up with.";
    if (!pw) fe.password = "Enter your password.";
    setFieldErr(fe);
    if (fe.email || fe.password) return;
    setBusy(em);
    setErr(null);
    try {
      const u = await signIn(em, pw);
      toast.show({ tone: "success", title: `Welcome back, ${u.name.split(" ")[0]}` });
      navigate(HOME[u.role]);
    } catch (x) {
      setErr(x instanceof ApiError ? x : new ApiError(500, "UNKNOWN", "We couldn't sign you in. Please try again."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <AuthShell
      title="Sign in"
      sub="Welcome back. Sign in to your donor, volunteer, shelter or admin account."
      foot={
        <>
          New to Blanket Run? <a className="link" href={href("signup")}>Create an account</a>
        </>
      }
    >
      {params.get("verified") && <Banner tone="green" icon="check-circle" title="Your email is verified. You can sign in now." />}
      {params.get("reset") && <Banner tone="green" icon="check-circle" title="Your password is changed. Sign in with the new one." />}
      {err?.code === "USER_NOT_CONFIRMED" && (
        <Banner title="Please verify your email first.">
          We sent a 6-digit code when you signed up.{" "}
          <a className="link" href={href("verify", { email })}>
            Enter the code
          </a>
        </Banner>
      )}
      {err?.code === "DEACTIVATED" && <Banner icon="ban" title="This account is deactivated.">{err.message}</Banner>}
      {err?.code === "REJECTED" && <Banner icon="user-x" title="This registration wasn't approved.">{err.message}</Banner>}
      {err && !["USER_NOT_CONFIRMED", "DEACTIVATED", "REJECTED"].includes(err.code) && <Banner title={err.message} />}

      <form
        className="auth-form"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          go();
        }}
        noValidate
      >
        <TextField label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={fieldErr.email} />
        <div className="pw-wrap">
          <TextField label="Password" type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={fieldErr.password} />
          <button type="button" className="pw-toggle" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"}>
            <Icon name="eye" size={18} />
          </button>
        </div>
        <a className="link small-link right" href={href("forgot", email ? { email } : undefined)}>
          Forgot password?
        </a>
        <Button variant="filled" className="btn-large" busy={busy === email && !!busy} type="submit">
          Sign in
        </Button>
      </form>

      {api.mode === "demo" && (
        <div className="quick">
          <p className="quick-title">
            Try a sample account <span className="muted">· password {DEMO_PASSWORD}</span>
          </p>
          <div className="quick-grid">
            {QUICK_ACCOUNTS.map((a) => (
              <button key={a.email} className="quick-btn" disabled={!!busy} onClick={() => go(a.email, DEMO_PASSWORD)}>
                <strong>{a.label}</strong>
                <span>{a.who}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </AuthShell>
  );
}

const ROLE_INFO: { role: Exclude<Role, "ADMIN">; icon: string; body: string }[] = [
  { role: "DONOR", icon: "gift", body: "Give blankets and winter clothes" },
  { role: "VOLUNTEER", icon: "pickups", body: "Collect and deliver donations" },
  { role: "SHELTER", icon: "shelter", body: "Ask for what your residents need" },
];

const INDIAN_MOBILE_RE = /^(?:\+91)?[6-9]\d{9}$/;

function normalizeIndianPhone(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.replace(/^\+91\s+/, "+91");
}

export function SignUp() {
  const { params } = useLocation();
  const { refresh } = useSession();
  const start = (params.get("role") ?? "DONOR").toUpperCase();
  const [role, setRole] = useState<Exclude<Role, "ADMIN">>(start === "VOLUNTEER" || start === "SHELTER" ? start : "DONOR");
  const [f, setF] = useState({ name: "", email: "", phone: "", org: "", address: "", city: "", state: "", password: "", confirm: "" });
  const [proof, setProof] = useState<File | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [showPw, setShowPw] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pendingDone, setPendingDone] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const x: Record<string, string> = {};
    if (f.name.trim().length < 2) x.name = "Enter your full name.";
    if (!/^\S+@\S+\.\S+$/.test(f.email)) x.email = "Enter a valid email address.";
    const phoneTrimmed = f.phone.trim();
    const phoneNormalized = normalizeIndianPhone(f.phone);
    if (role === "SHELTER" && api.mode === "express") {
      if (phoneTrimmed.length < 7 || phoneTrimmed.length > 20 || !/^[+\d\s()-]{7,20}$/.test(phoneTrimmed)) {
        x.phone = "Enter a valid phone number (7–20 characters).";
      }
      if (f.address.trim().length < 5) x.address = "Enter the shelter address (at least 5 characters).";
      if (f.city.trim().length < 2) x.city = "Enter the city.";
      if (f.state.trim().length < 2) x.state = "Enter the state.";
      if (!proof) {
        x.proof = "Upload a verification document (PDF, PNG or JPEG, 20–50 KB).";
      } else {
        const validExt = /\.(pdf|png|jpe?g)$/i.test(proof.name);
        if (!validExt) x.proof = "Only PDF, PNG, or JPEG files are allowed.";
        else if (proof.size < 20 * 1024 || proof.size > 50 * 1024) {
          x.proof = "Verification document must be between 20 KB and 50 KB.";
        }
      }
    } else if (role === "VOLUNTEER" && api.mode === "express") {
      if (!phoneNormalized || !INDIAN_MOBILE_RE.test(phoneNormalized)) {
        x.phone = "Enter a valid 10-digit Indian mobile number starting with 6–9 (optional +91 prefix).";
      }
      if (f.address.trim().length < 5) x.address = "Enter your address (at least 5 characters).";
      if (proof) {
        const validExt = /\.(pdf|png|jpe?g)$/i.test(proof.name);
        if (!validExt) x.proof = "Only PDF, PNG, or JPEG files are allowed.";
        else if (proof.size < 20 * 1024 || proof.size > 50 * 1024) {
          x.proof = "Verification document must be between 20 KB and 50 KB.";
        }
      }
    } else {
      if (phoneNormalized && !INDIAN_MOBILE_RE.test(phoneNormalized)) {
        x.phone = "Enter a valid 10-digit Indian mobile number starting with 6–9 (optional +91 prefix).";
      }
      if (proof && proof.size > 5_000_000) x.proof = "Choose a file under 5 MB.";
    }
    if (role === "SHELTER" && f.org.trim().length < 2) x.org = "Enter the shelter or NGO name.";
    if (!strong(f.password)) x.password = "Your password doesn't meet all the rules yet.";
    if (f.confirm !== f.password) x.confirm = "The two passwords don't match.";
    setErrs(x);
    if (Object.keys(x).length) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await api.signUp({
        name: f.name,
        email: f.email,
        password: f.password,
        role,
        phone: (role === "SHELTER" ? phoneTrimmed : phoneNormalized) || undefined,
        organizationName: f.org || undefined,
        address: f.address || undefined,
        city: f.city || undefined,
        state: f.state || undefined,
        proof,
      });
      if (api.mode === "express") {
        if (res.pendingApproval) {
          setPendingDone(true);
          return;
        }
        await refresh();
        navigate("donor");
        return;
      }
      remember(res.demoCode);
      navigate("verify", { email: f.email.trim().toLowerCase() });
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : "We couldn't create your account. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Create your account"
      sub="Choose how you'd like to help. Every account is checked by an admin before it can act."
      foot={
        <>
          Already have an account? <a className="link" href={href("signin")}>Sign in</a>
        </>
      }
    >
      {err && <Banner title={err} />}
      {pendingDone && (
        <Banner
          tone="green"
          icon="check-circle"
          title={
            role === "SHELTER"
              ? "Shelter registration submitted — pending admin approval."
              : "Volunteer registration submitted — pending admin approval."
          }
        >
          Your account is awaiting admin verification. You can{" "}
          <a className="link" href={href("signin", { email: f.email.trim().toLowerCase() })}>
            sign in
          </a>{" "}
          once an administrator approves your registration.
        </Banner>
      )}
      <form className="auth-form" onSubmit={submit} noValidate>
        <fieldset className="role-pick">
          <legend>I'm joining as</legend>
          {ROLE_INFO.map((r) => (
            <label key={r.role} className={`role-option${role === r.role ? " on" : ""}`}>
              <input type="radio" name="role" value={r.role} checked={role === r.role} onChange={() => setRole(r.role)} />
              <Icon name={r.icon} size={20} />
              <strong>{ROLE_LABEL[r.role]}</strong>
              <span>{r.body}</span>
            </label>
          ))}
        </fieldset>
        <TextField label="Full name" autoComplete="name" value={f.name} onChange={set("name")} error={errs.name} />
        {role !== "DONOR" && (
          <TextField
            label={role === "SHELTER" ? "Shelter or NGO name" : "College, company or group (optional)"}
            autoComplete="organization"
            value={f.org}
            onChange={set("org")}
            error={errs.org}
          />
        )}
        {role !== "DONOR" && (
          <TextField
            label={role === "SHELTER" ? "Shelter address" : "Address"}
            autoComplete="street-address"
            value={f.address}
            onChange={set("address")}
            error={errs.address}
          />
        )}
        {role === "SHELTER" && (
          <div className="two-col">
            <TextField label="City" autoComplete="address-level2" value={f.city} onChange={set("city")} error={errs.city} />
            <TextField label="State" autoComplete="address-level1" value={f.state} onChange={set("state")} error={errs.state} />
          </div>
        )}
        <div className="two-col">
          <TextField label="Email" type="email" autoComplete="email" value={f.email} onChange={set("email")} error={errs.email} />
          <TextField
            label={(role === "SHELTER" || role === "VOLUNTEER") && api.mode === "express" ? "Phone" : "Phone (optional)"}
            type="tel"
            autoComplete="tel"
            placeholder="+91"
            value={f.phone}
            onChange={set("phone")}
            error={errs.phone}
          />
        </div>
        <div className="pw-wrap">
          <TextField label="Password" type={showPw ? "text" : "password"} autoComplete="new-password" value={f.password} onChange={set("password")} error={errs.password} />
          <button type="button" className="pw-toggle" onClick={() => setShowPw((s) => !s)} aria-label={showPw ? "Hide password" : "Show password"}>
            <Icon name={showPw ? "eye-off" : "eye"} size={18} />
          </button>
        </div>
        <PasswordRules value={f.password} />
        <div className="pw-wrap">
          <TextField label="Confirm password" type={showConfirm ? "text" : "password"} autoComplete="new-password" value={f.confirm} onChange={set("confirm")} error={errs.confirm} />
          <button type="button" className="pw-toggle" onClick={() => setShowConfirm((s) => !s)} aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}>
            <Icon name={showConfirm ? "eye-off" : "eye"} size={18} />
          </button>
        </div>
        {role !== "DONOR" && (
          <div className="input-field">
            <label htmlFor="proof">
              {role === "SHELTER" && api.mode === "express"
                ? "Verification document (PDF, PNG or JPEG, 20–50 KB)"
                : role === "SHELTER"
                  ? "NGO registration certificate (optional now)"
                  : "ID card or college ID (optional now)"}
            </label>
            <label className={`file-drop${proof ? " has-file" : ""}`} htmlFor="proof">
              <Icon name={proof ? "file" : "upload"} size={20} />
              <span>{proof ? proof.name : "Choose a PDF, PNG or JPEG"}</span>
              <input id="proof" type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" onChange={(e) => setProof(e.target.files?.[0] ?? null)} />
            </label>
            {errs.proof ? (
              <span className="input-error">{errs.proof}</span>
            ) : (
              <span className="input-hint">
                {role === "SHELTER" && api.mode === "express"
                  ? "Required for shelter approval (20 KB – 50 KB PDF, PNG, or JPEG)."
                  : "It helps an admin approve you faster. You can also add it later from your profile."}
              </span>
            )}
          </div>
        )}
        <Button variant="filled" className="btn-large" busy={busy} type="submit">
          Create account
        </Button>
      </form>
    </AuthShell>
  );
}

export function Verify() {
  const { params } = useLocation();
  const toast = useToast();
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [, bump] = useState(0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) {
      setErr("Enter the 6-digit code from the email.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      await api.confirmSignUp(email, code);
      sessionStorage.removeItem(CODE_KEY);
      navigate("signin", { email, verified: "1" });
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : "We couldn't check that code. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    try {
      const res = await api.resendCode(email);
      remember(res.demoCode);
      bump((n) => n + 1);
      toast.show({ tone: "success", title: "New code sent", body: `Check ${email}.` });
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : "We couldn't send a new code.");
    }
  }

  return (
    <AuthShell title="Check your email" sub={<>We sent a 6-digit code to <strong>{email || "your email"}</strong>. Enter it to verify your account.</>}>
      <DemoCode />
      {err && <Banner title={err} />}
      <form className="auth-form" onSubmit={submit} noValidate>
        {!params.get("email") && <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
        <TextField label="Verification code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="code-field" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
        <Button variant="filled" className="btn-large" busy={busy} type="submit">
          Verify email
        </Button>
        <button type="button" className="link small-link center" onClick={resend} disabled={!email}>
          Didn't get it? Send a new code
        </button>
      </form>
    </AuthShell>
  );
}

export function Forgot() {
  const { params } = useLocation();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setErr("Enter the email you signed up with.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const res = await api.forgotPassword(email);
      remember(res.demoCode);
      setStep("code");
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : "We couldn't send a code. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function reset(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) return setErr("Enter the 6-digit code from the email.");
    if (!strong(pw)) return setErr("Your new password doesn't meet all the rules yet.");
    if (pw !== confirm) return setErr("The two passwords don't match.");
    setBusy(true);
    setErr(null);
    try {
      await api.confirmForgotPassword(email, code, pw);
      sessionStorage.removeItem(CODE_KEY);
      navigate("signin", { email, reset: "1" });
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : "We couldn't change your password. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title={step === "email" ? "Reset your password" : "Choose a new password"}
      sub={step === "email" ? "Enter your email and we'll send you a 6-digit code." : <>Enter the code we sent to <strong>{email}</strong> and your new password.</>}
      foot={
        <>
          Remembered it? <a className="link" href={href("signin", email ? { email } : undefined)}>Back to sign in</a>
        </>
      }
    >
      {step === "code" && <DemoCode />}
      {err && <Banner title={err} />}
      {step === "email" ? (
        <form className="auth-form" onSubmit={send} noValidate>
          <TextField label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Button variant="filled" className="btn-large" busy={busy} type="submit">
            Send code
          </Button>
        </form>
      ) : (
        <form className="auth-form" onSubmit={reset} noValidate>
          <TextField label="Code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="code-field" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
          <TextField label="New password" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
          <PasswordRules value={pw} />
          <TextField label="Confirm new password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          <Button variant="filled" className="btn-large" busy={busy} type="submit">
            Change password
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
