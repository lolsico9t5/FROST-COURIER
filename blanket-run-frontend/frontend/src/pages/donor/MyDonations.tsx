import { useEffect, useRef, useState } from "react";
import { api, CONDITIONS, plural, remaining, type Donation, type DonationStatus, type SavedAddress } from "../../api";
import { useSession } from "../../auth/session";
import { AddressEditor, AddressList, useAddresses } from "../../components/Addresses";
import { SelectField, TextArea, TextField } from "../../components/Field";
import { CATEGORY_ICON, Icon } from "../../components/Icon";
import { MapPicker, reverseGeocode } from "../../components/Map";
import { DonationPill, PriorityPill, VerifiedBadge } from "../../components/status";
import { useToast } from "../../components/Toast";
import { Button, Empty, Page, Panel, Segmented, SkeletonRows, Stepper } from "../../components/ui";
import { date } from "../../lib/format";
import { href, navigate, useLocation } from "../../lib/router";
import { useAction, useBoard } from "../../lib/useData";
import { byNewest } from "../../lib/views";

type Filter = "all" | "active" | "done" | "cancelled";
const ACTIVE: DonationStatus[] = ["PENDING", "MATCHED", "PICKUP_SCHEDULED", "IN_TRANSIT"];
const DONOR_CATEGORIES = ["Blankets", "Jackets"] as const;

export function MyDonations() {
  const { user } = useSession();
  const { params } = useLocation();
  const toast = useToast();
  const board = useBoard();
  const addresses = useAddresses();
  const { busy, run } = useAction();
  const formRef = useRef<HTMLDivElement>(null);

  const needId = params.get("need");
  const need = board.data?.needs.find((n) => n.id === needId && n.status === "ACTIVE");

  const [category, setCategory] = useState<string>("Blankets");
  const [quantity, setQuantity] = useState(5);
  const [condition, setCondition] = useState<string>("Like new");
  const [notes, setNotes] = useState("");
  const [addressText, setAddressText] = useState("");
  const [lat, setLat] = useState<number | null>(null);
  const [lng, setLng] = useState<number | null>(null);
  const [addrId, setAddrId] = useState<string | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<Filter>("all");
  const [saveOpen, setSaveOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const filled = useRef(false);

  useEffect(() => {
    if (need) {
      if ((DONOR_CATEGORIES as readonly string[]).includes(need.category)) {
        setCategory(need.category);
      }
      setQuantity(Math.max(1, Math.min(remaining(need), 20)));
    }
  }, [need?.id]);

  useEffect(() => {
    if (filled.current || !addresses.data) return;
    const def = addresses.data.find((a) => a.isDefault) ?? addresses.data[0];
    if (def) use(def, false);
    filled.current = true;
  }, [addresses.data]);

  useEffect(() => {
    if (params.get("new") || needId) setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 200);
  }, []);

  function use(a: SavedAddress, announce = true) {
    setAddrId(a.id);
    setAddressText([a.addressLine, a.city, a.pincode].filter(Boolean).join(", "));
    setLat(a.lat ?? null);
    setLng(a.lng ?? null);
    setErrs((e) => ({ ...e, address: "" }));
    if (announce) toast.show({ tone: "neutral", title: `Using ${a.label}` });
  }

  async function pick(la: number, ln: number, source: "map" | "gps") {
    setLat(la);
    setLng(ln);
    setAddrId(null);
    const g = await reverseGeocode(la, ln);
    if (g?.line) setAddressText([g.line, g.city, g.pincode].filter(Boolean).join(", "));
    else if (source === "gps" && !addressText) setAddressText("");
  }

  function startEdit(d: Donation) {
    setEditingId(d.id);
    setCategory(d.category);
    setQuantity(d.quantity);
    setCondition(d.condition || "Like new");
    setNotes(d.notes ?? "");
    setAddressText(d.addressText ?? "");
    setLat(d.lat ?? null);
    setLng(d.lng ?? null);
    setAddrId(null);
    setErrs({});
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function cancelEdit() {
    setEditingId(null);
    setCategory("Blankets");
    setQuantity(5);
    setCondition("Like new");
    setNotes("");
    setErrs({});
  }

  async function submit() {
    const e: Record<string, string> = {};
    if (quantity < 1) e.quantity = "Add at least one item.";
    if (addressText.trim().length < 6) e.address = "Add the pickup address, or drop a pin on the map.";
    if (lat == null) e.pin = "Drop a pin so your volunteer can find you.";
    setErrs(e);
    if (Object.keys(e).length) return;
    if (editingId) {
      const updated = await run("create", () =>
        api.updateDonation(editingId, {
          category,
          quantity,
          condition,
          notes: notes || undefined,
          addressText,
          lat,
          lng,
        }),
      );
      if (updated) {
        toast.show({ tone: "success", title: "Donation updated" });
        cancelEdit();
        document.getElementById("history")?.scrollIntoView({ behavior: "smooth" });
      }
      return;
    }
    const d = await run("create", () =>
      api.createDonation({
        category,
        quantity,
        condition,
        notes: notes || undefined,
        addressText,
        lat,
        lng,
        shelterNeedId: need?.id ?? null,
        shelterId: need?.shelterId ?? null,
      }),
    );
    if (d) {
      toast.show({
        tone: "success",
        title: need ? `Matched with ${need.shelterName}` : "Donation listed",
        body: need ? "A volunteer will pick a time to collect it. Follow it in Matches & pickup." : "We'll match it with a shelter that needs it and let you know.",
      });
      setNotes("");
      if (need) navigate("donor-matches");
      else document.getElementById("history")?.scrollIntoView({ behavior: "smooth" });
    }
  }

  const mine = board.data ? byNewest(board.data.donations.filter((d) => d.donorId === user!.userId)) : [];
  const matchOf = (id: string) => board.data?.matches.find((m) => m.donationId === id);
  const shown = mine.filter((d) => (filter === "all" ? true : filter === "active" ? ACTIVE.includes(d.status) : filter === "done" ? d.status === "COMPLETED" : d.status === "CANCELLED"));
  const counts = { all: mine.length, active: mine.filter((d) => ACTIVE.includes(d.status)).length, done: mine.filter((d) => d.status === "COMPLETED").length, cancelled: mine.filter((d) => d.status === "CANCELLED").length };

  return (
    <Page title="My donations" subtitle="List what you're giving, pin where it can be collected, and follow it to the shelter.">
      <div className="dash donate-dash" ref={formRef}>
        <Panel
          title={editingId ? "Edit donation" : "New donation"}
          sub={editingId ? "Update your pending donation details below." : need ? undefined : "We'll match it with the shelter that needs it most, or pick one in Find NGO."}
          className="donate-form"
        >
          {editingId && (
            <div className="need-banner">
              <span className="glyph tone-blue-bg">
                <Icon name="pencil" size={18} />
              </span>
              <div>
                <strong>Editing pending donation</strong>
                <span>Changes apply immediately while status is Pending.</span>
              </div>
              <Button variant="plain" className="btn-small" onClick={cancelEdit}>
                Cancel edit
              </Button>
            </div>
          )}
          {!editingId && need && (
            <div className="need-banner">
              <span className="glyph tone-blue-bg">
                <Icon name="shelter" size={18} />
              </span>
              <div>
                <strong>
                  Donating to {need.shelterName} {need.isVerifiedNGO && <VerifiedBadge small />}
                </strong>
                <span>
                  They still need {plural(remaining(need), need.category)} · <PriorityPill priority={need.priority} small />
                </span>
              </div>
              <a className="icon-btn" href={href("donor-donations")} aria-label="Donate without choosing a shelter">
                <Icon name="x" size={16} />
              </a>
            </div>
          )}
          <div className="form">
            <div className="input-field">
              <span className="label">What are you giving?</span>
              <div className="cat-grid" role="radiogroup" aria-label="Category">
                {DONOR_CATEGORIES.map((c) => (
                  <button key={c} type="button" role="radio" aria-checked={category === c} className={`cat-option${category === c ? " on" : ""}`} disabled={!!need && need.category !== c} onClick={() => setCategory(c)}>
                    <Icon name={CATEGORY_ICON[c]} size={22} />
                    <span>{c}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="two-col">
              <div className="input-field">
                <span className="label">Quantity</span>
                <Stepper label={category.toLowerCase()} value={quantity} min={1} max={500} onChange={setQuantity} />
                {errs.quantity && <span className="input-error">{errs.quantity}</span>}
              </div>
              <SelectField label="Condition" value={condition} onChange={(e) => setCondition(e.target.value)}>
                {CONDITIONS.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </SelectField>
            </div>
            <TextArea label="Notes for the volunteer (optional)" rows={2} placeholder="Gate code, best time to call, size details…" value={notes} onChange={(e) => setNotes(e.target.value)} />

            <div className="input-field">
              <span className="label">Pickup location</span>
              {addresses.data && addresses.data.length > 0 && (
                <div className="chip-row" role="group" aria-label="Saved addresses">
                  {addresses.data.map((a) => (
                    <button key={a.id} type="button" className={`chip${addrId === a.id ? " on" : ""}`} aria-pressed={addrId === a.id} onClick={() => use(a)}>
                      <Icon name="pin" size={14} /> {a.label}
                    </button>
                  ))}
                </div>
              )}
              <MapPicker lat={lat} lng={lng} onChange={pick} />
              {errs.pin && <span className="input-error">{errs.pin}</span>}
            </div>
            <TextField label="Address" hint="Filled from the pin. You can edit it." value={addressText} onChange={(e) => setAddressText(e.target.value)} error={errs.address} />
            {!addrId && lat != null && (
              <button type="button" className="link small-link" onClick={() => setSaveOpen(true)}>
                <Icon name="plus" size={14} /> Save this as an address
              </button>
            )}
            <Button variant="filled" className="btn-large" busy={busy === "create"} onClick={submit}>
              {editingId ? "Save changes" : need ? `Donate ${plural(quantity, category)} to ${need.shelterName}` : `List ${plural(quantity, category)}`}
            </Button>
          </div>
        </Panel>

        <Panel title="Saved addresses" sub="Home, hostel or office, ready in one click.">
          <AddressList onUse={(a) => use(a)} compact />
        </Panel>
      </div>

      <section id="history">
        <div className="section-head row-intro">
          <h2>Donation history</h2>
          <Segmented<Filter>
            label="Filter donations"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: `All (${counts.all})` },
              { value: "active", label: `Active (${counts.active})` },
              { value: "done", label: `Completed (${counts.done})` },
              { value: "cancelled", label: `Cancelled (${counts.cancelled})` },
            ]}
          />
        </div>
        {board.error && !board.data ? (
          <Empty
            icon="alert"
            title="Couldn't load donation history"
            body={board.error.message}
            action={
              <Button variant="tinted" onClick={board.reload}>
                Retry
              </Button>
            }
          />
        ) : !board.data ? (
          <SkeletonRows n={4} />
        ) : shown.length === 0 ? (
          <Empty icon="gift" title={filter === "all" ? "No donations yet" : "Nothing here"} body={filter === "all" ? "Your first donation will show up here." : "Try another filter."} />
        ) : (
          <>
            {board.error && (
              <div className="callout tone-orange" role="alert">
                <Icon name="alert" size={20} />
                <div>
                  <strong>Couldn't refresh donation history</strong>
                  <p>{board.error.message}</p>
                </div>
                <Button variant="plain" className="btn-small" onClick={board.reload}>
                  Retry
                </Button>
              </div>
            )}
            <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Condition</th>
                  <th>Listed</th>
                  <th>Pickup from</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {shown.map((d, i) => {
                  const m = matchOf(d.id);
                  const canCancel = (d.status === "PENDING" || d.status === "MATCHED") && !m?.volunteerId;
                  return (
                    <tr key={d.id} style={{ ["--i" as string]: i }}>
                      <td className="cell-first">
                        <span className="cell-main">
                          <span className="glyph tone-blue-bg small">
                            <Icon name={CATEGORY_ICON[d.category] ?? "stock"} size={16} />
                          </span>
                          <span>
                            <strong>{plural(d.quantity, d.category)}</strong>
                            {d.notes && <small>{d.notes}</small>}
                          </span>
                        </span>
                      </td>
                      <td data-label="Condition" className="cell-muted">{d.condition ?? "—"}</td>
                      <td data-label="Listed" className="cell-muted">{date(d.createdAt)}</td>
                      <td data-label="Pickup from" className="cell-muted cell-wrap">{d.addressText}</td>
                      <td data-label="Status">
                        <DonationPill status={d.status} small />
                      </td>
                      <td className="cell-actions">
                        {canCancel ? (
                          <>
                            {d.status === "PENDING" && (
                              <Button variant="plain" className="btn-small" onClick={() => startEdit(d)}>
                                Edit
                              </Button>
                            )}
                            <Button variant="plain" className="btn-small danger-text" busy={busy === "cancel" + d.id} onClick={() => run("cancel" + d.id, () => api.cancelDonation(d.id)).then(() => toast.show({ tone: "neutral", title: "Donation cancelled" }))}>
                              Cancel
                            </Button>
                          </>
                        ) : m ? (
                          <a className="link small-link" href={href("donor-matches", { open: m.id })}>
                            Track
                          </a>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>

      <AddressEditor
        open={saveOpen}
        initial={{ addressLine: addressText.split(",").slice(0, 2).join(",").trim(), lat, lng }}
        onClose={() => setSaveOpen(false)}
        onSaved={(a) => setAddrId(a.id)}
      />
    </Page>
  );
}
