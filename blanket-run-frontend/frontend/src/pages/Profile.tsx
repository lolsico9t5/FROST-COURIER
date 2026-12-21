import { useEffect, useState } from "react";
import { api, LIVE_AVAILABLE, ROLE_LABEL, switchMode } from "../api";
import { useSession } from "../auth/session";
import { AddressList } from "../components/Addresses";
import { TextArea, TextField } from "../components/Field";
import { Icon } from "../components/Icon";
import { ProofViewer } from "../components/ProofViewer";
import { ApprovalPill, RoleBadge, VerifiedBadge } from "../components/status";
import { useToast } from "../components/Toast";
import { Button, Page, Panel } from "../components/ui";
import { date, initials } from "../lib/format";
import { useAction } from "../lib/useData";

const INDIAN_MOBILE_RE = /^(?:\+91)?[6-9]\d{9}$/;

function normalizeIndianPhone(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.replace(/^\+91\s+/, "+91");
}

export function Profile() {
  const { user, setUser } = useSession();
  const toast = useToast();
  const { busy, run } = useAction();
  const [f, setF] = useState({ name: "", phone: "", details: "", organizationName: "" });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [pw, setPw] = useState({ old: "", next: "", confirm: "" });
  const [pwErr, setPwErr] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);

  useEffect(() => {
    if (user) setF({ name: user.name, phone: user.phone ?? "", details: user.details ?? "", organizationName: user.organizationName ?? "" });
  }, [user?.userId]);

  if (!user) return null;

  async function save() {
    const e: Record<string, string> = {};
    if (f.name.trim().length < 2) e.name = "Enter your full name.";
    const phoneNormalized = normalizeIndianPhone(f.phone);
    if (phoneNormalized && !INDIAN_MOBILE_RE.test(phoneNormalized)) {
      e.phone = "Enter a valid 10-digit Indian mobile number starting with 6–9 (optional +91 prefix).";
    }
    if (user!.role === "SHELTER" && f.organizationName.trim().length < 2) e.org = "Enter the shelter or NGO name.";
    setErrs(e);
    if (Object.keys(e).length) return;
    const u = await run("save", () =>
      api.updateProfile({
        name: f.name.trim(),
        phone: phoneNormalized || null,
        details: f.details.trim() || null,
        organizationName: f.organizationName || null,
      }),
    );
    if (u) {
      setUser(u);
      toast.show({ tone: "success", title: "Profile saved" });
    }
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    if (api.mode === "express") {
      if (!/\.(pdf|png|jpe?g)$/i.test(file.name)) {
        toast.show({ tone: "warning", title: "Unsupported file format", body: "Choose a PDF, PNG, or JPEG file." });
        return;
      }
      if (file.size < 20 * 1024 || file.size > 50 * 1024) {
        toast.show({ tone: "warning", title: "Invalid file size", body: "Verification document must be between 20 KB and 50 KB." });
        return;
      }
    } else if (file.size > 5_000_000) {
      toast.show({ tone: "warning", title: "That file is too big", body: "Choose a PDF or photo under 5 MB." });
      return;
    }
    const key = await run("proof", () => api.uploadProof(file));
    if (key) {
      setUser({ ...user!, proofKey: key });
      toast.show({ tone: "success", title: "Document uploaded", body: user!.approvalStatus === "PENDING" ? "An admin will check it with your account." : undefined });
    }
  }

  async function changePw() {
    setPwErr(null);
    if (pw.next.length < 8 || !/[a-z]/.test(pw.next) || !/[A-Z]/.test(pw.next) || !/\d/.test(pw.next) || !/[^A-Za-z0-9]/.test(pw.next)) return setPwErr("Use 8 or more characters with upper and lower case letters, a number and a symbol.");
    if (pw.next !== pw.confirm) return setPwErr("The two new passwords don't match.");
    const ok = await run("pw", () => api.changePassword(pw.old, pw.next).then(() => true));
    if (ok) {
      setPw({ old: "", next: "", confirm: "" });
      toast.show({ tone: "success", title: "Password changed" });
    }
  }

  return (
    <Page title="Profile settings" subtitle="Your details, verification document and sign-in.">
      <div className="profile-head panel">
        <span className="avatar large">{initials(user.name)}</span>
        <div>
          <h2>
            {user.name} {user.isVerifiedNGO && <VerifiedBadge />}
          </h2>
          <p className="muted">
            {user.email} · joined {date(user.createdAt)}
          </p>
          <div className="chip-row">
            <RoleBadge role={user.role} />
            {user.role !== "ADMIN" && <ApprovalPill status={user.approvalStatus} small />}
          </div>
        </div>
      </div>

      <div className="dash equal">
        <Panel title="Your details" sub="Volunteers and shelters see your name and phone only for pickups you share.">
          <div className="form">
            <TextField label="Full name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} error={errs.name} />
            {user.role !== "DONOR" && user.role !== "ADMIN" && (
              <TextField label={user.role === "SHELTER" ? "Shelter or NGO name" : "College, company or group"} value={f.organizationName} onChange={(e) => setF({ ...f, organizationName: e.target.value })} error={errs.org} />
            )}
            <TextField label="Email" value={user.email} disabled hint="Your sign-in email can't be changed here." />
            <TextField label="Phone" type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} error={errs.phone} />
            <TextArea label={user.role === "SHELTER" ? "About your shelter" : "About you"} rows={3} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} />
            <Button variant="filled" busy={busy === "save"} onClick={save}>
              Save details
            </Button>
          </div>
        </Panel>

        <div className="stack">
          {user.role !== "ADMIN" && (
            <Panel title="Verification document" sub={user.role === "SHELTER" ? "Your NGO registration or trust certificate." : user.role === "VOLUNTEER" ? "A government or college ID." : "Optional for donors."}>
              <div className="proof-row">
                <span className="glyph tone-gray-bg">
                  <Icon name="file" size={20} />
                </span>
                <span className="row-main">
                  <span className="row-title">{user.proofKey ? user.proofKey.split("/").pop()?.replace(/^\d+-/, "") : "No document yet"}</span>
                  <span className="row-sub">
                    {user.proofKey
                      ? "Only you and admins can open it."
                      : api.mode === "express"
                        ? "PDF, PNG or JPEG, 20 KB – 50 KB."
                        : "PDF or photo, up to 5 MB."}
                  </span>
                </span>
                {user.proofKey && (
                  <Button variant="tinted" className="btn-small" onClick={() => setViewing(user.proofKey!)}>
                    <Icon name="eye" size={15} /> View
                  </Button>
                )}
              </div>
              <label className={`btn btn-gray file-btn${busy === "proof" ? " busy" : ""}`}>
                <Icon name="upload" size={16} />
                {user.proofKey ? "Replace document" : "Upload document"}
                <input type="file" accept={api.mode === "express" ? ".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" : "image/*,application/pdf"} onChange={(e) => upload(e.target.files?.[0])} disabled={busy === "proof"} />
              </label>
            </Panel>
          )}

          <Panel title="Change password" sub="You'll stay signed in on this device.">
            <div className="form">
              {pwErr && <p className="input-error">{pwErr}</p>}
              <TextField label="Current password" type="password" autoComplete="current-password" value={pw.old} onChange={(e) => setPw({ ...pw, old: e.target.value })} />
              <TextField label="New password" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
              <TextField label="Confirm new password" type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
              <Button variant="gray" busy={busy === "pw"} onClick={changePw} disabled={!pw.old || !pw.next}>
                <Icon name="key" size={16} /> Change password
              </Button>
            </div>
          </Panel>
        </div>
      </div>

      {user.role === "DONOR" && (
        <Panel title="Saved addresses" sub="Used to fill the donation form and move the map pin.">
          <AddressList />
        </Panel>
      )}

      <Panel
        title="Data source"
        sub={
          api.mode === "express"
            ? "Connected to your Express + DynamoDB backend."
            : api.mode === "live"
              ? "Connected to your AWS Amplify backend."
              : "Running on sample data in this browser."
        }
      >
        <div className="proof-row">
          <span className="glyph tone-gray-bg">
            <Icon name={api.mode === "demo" ? "sliders" : "bolt"} size={20} />
          </span>
          <span className="row-main">
            <span className="row-title">
              {api.mode === "express" ? "Live Express + DynamoDB mode" : api.mode === "live" ? "Live AWS Amplify mode" : "Demo mode"}
            </span>
            <span className="row-sub">
              {api.mode === "express"
                ? `You're signed in as ${ROLE_LABEL[user.role].toLowerCase()} via JWT.`
                : LIVE_AVAILABLE
                  ? `You're signed in as ${ROLE_LABEL[user.role].toLowerCase()} in this mode only.`
                  : "Add amplify_outputs.json with npx ampx sandbox to use the live backend."}
            </span>
          </span>
          {LIVE_AVAILABLE && (
            <Button variant="gray" className="btn-small" onClick={() => switchMode(api.mode === "live" ? "demo" : "live")}>
              Switch to {api.mode === "live" ? "demo" : "live"}
            </Button>
          )}
        </div>
      </Panel>

      <ProofViewer proofKey={viewing} who={user.name} onClose={() => setViewing(null)} />
    </Page>
  );
}
