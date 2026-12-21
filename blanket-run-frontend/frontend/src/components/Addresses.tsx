import { useState } from "react";
import { api, type AddressInput, type SavedAddress } from "../api";
import { useAction, useData } from "../lib/useData";
import { TextField } from "./Field";
import { Icon } from "./Icon";
import { MapPicker, reverseGeocode } from "./Map";
import { Sheet } from "./Sheet";
import { useToast } from "./Toast";
import { Button, Empty, SkeletonRows } from "./ui";

export function useAddresses() {
  return useData(() => api.listAddresses());
}

export function AddressEditor({ open, initial, onClose, onSaved }: { open: boolean; initial?: Partial<AddressInput> | null; onClose: () => void; onSaved?: (a: SavedAddress) => void }) {
  const [f, setF] = useState<AddressInput>({ label: "", addressLine: "", city: "", pincode: "", lat: null, lng: null });
  const [key, setKey] = useState<string>("");
  const [errs, setErrs] = useState<Record<string, string>>({});
  const { busy, run } = useAction();
  const toast = useToast();

  const k = JSON.stringify(initial ?? {}) + open;
  if (open && key !== k) {
    setKey(k);
    setF({ label: "", addressLine: "", city: "Madurai", pincode: "", lat: null, lng: null, ...initial });
    setErrs({});
  }

  async function pick(lat: number, lng: number) {
    setF((x) => ({ ...x, lat, lng }));
    const g = await reverseGeocode(lat, lng);
    if (g) setF((x) => ({ ...x, addressLine: x.addressLine || g.line, city: g.city ?? x.city, pincode: g.pincode ?? x.pincode }));
  }

  async function save() {
    const e: Record<string, string> = {};
    if (!f.label.trim()) e.label = "Give it a short name, like Home or Office.";
    if (f.addressLine.trim().length < 5) e.addressLine = "Enter the street address.";
    if (f.pincode && !/^\d{6}$/.test(f.pincode)) e.pincode = "Pincodes have 6 digits.";
    setErrs(e);
    if (Object.keys(e).length) return;
    const a = await run("save", () => api.saveAddress(f));
    if (a) {
      toast.show({ tone: "success", title: f.id ? "Address updated" : "Address saved" });
      onSaved?.(a);
      onClose();
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={f.id ? "Edit address" : "Save an address"}
      subtitle="Saved addresses fill the donation form in one click."
      footer={
        <>
          <Button variant="gray" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="filled" busy={busy === "save"} onClick={save}>
            Save address
          </Button>
        </>
      }
    >
      <div className="form">
        <div className="chip-row" role="group" aria-label="Quick labels">
          {["Home", "Office", "Hostel"].map((l) => (
            <button key={l} type="button" className={`chip${f.label === l ? " on" : ""}`} aria-pressed={f.label === l} onClick={() => setF((x) => ({ ...x, label: l }))}>
              {l}
            </button>
          ))}
        </div>
        <TextField label="Label" value={f.label} onChange={(e) => setF((x) => ({ ...x, label: e.target.value }))} error={errs.label} />
        <TextField label="Street address" value={f.addressLine} onChange={(e) => setF((x) => ({ ...x, addressLine: e.target.value }))} error={errs.addressLine} />
        <div className="two-col">
          <TextField label="City" value={f.city ?? ""} onChange={(e) => setF((x) => ({ ...x, city: e.target.value }))} />
          <TextField label="Pincode" inputMode="numeric" maxLength={6} value={f.pincode ?? ""} onChange={(e) => setF((x) => ({ ...x, pincode: e.target.value.replace(/\D/g, "") }))} error={errs.pincode} />
        </div>
        <MapPicker lat={f.lat} lng={f.lng} onChange={pick} height={220} />
      </div>
    </Sheet>
  );
}

export function AddressList({ onUse, compact }: { onUse?: (a: SavedAddress) => void; compact?: boolean }) {
  const { data, error, loading, reload } = useAddresses();
  const [editing, setEditing] = useState<Partial<AddressInput> | null>(null);
  const [open, setOpen] = useState(false);
  const { busy, run } = useAction();
  const toast = useToast();

  const edit = (a?: SavedAddress) => {
    setEditing(a ? { id: a.id, label: a.label, addressLine: a.addressLine, city: a.city ?? "", pincode: a.pincode ?? "", lat: a.lat, lng: a.lng, isDefault: !!a.isDefault } : null);
    setOpen(true);
  };

  return (
    <div className="addresses">
      {loading && !data ? (
        <SkeletonRows n={2} />
      ) : error && !data ? (
        <Empty
          icon="alert"
          title="Couldn't load saved addresses"
          body={error.message}
          action={
            <Button variant="tinted" onClick={reload}>
              Retry
            </Button>
          }
        />
      ) : !data?.length ? (
        <Empty icon="pin" title="No saved addresses yet" body="Save Home or Office once, and fill the form in one click next time." action={<Button variant="tinted" onClick={() => edit()}>Add an address</Button>} />
      ) : (
        <div className="group">
          {error && (
            <div className="callout tone-orange" role="alert">
              <Icon name="alert" size={20} />
              <div>
                <strong>Couldn't refresh addresses</strong>
                <p>{error.message}</p>
              </div>
              <Button variant="plain" className="btn-small" onClick={reload}>
                Retry
              </Button>
            </div>
          )}
          {data.map((a) => (
            <div className="row address-row" key={a.id}>
              <span className="glyph tone-blue-bg">
                <Icon name={a.label.toLowerCase() === "home" ? "home" : a.label.toLowerCase() === "office" ? "org" : "pin"} size={18} />
              </span>
              <span className="row-main">
                <span className="row-title">
                  {a.label} {a.isDefault && <span className="pill small tone-blue">Default</span>}
                </span>
                <span className="row-sub">
                  {a.addressLine}
                  {a.city ? `, ${a.city}` : ""}
                  {a.pincode ? ` ${a.pincode}` : ""}
                </span>
              </span>
              <span className="row-actions">
                {onUse && (
                  <Button variant="tinted" className="btn-small" onClick={() => onUse(a)}>
                    Use
                  </Button>
                )}
                {!compact && !a.isDefault && (
                  <Button variant="plain" className="btn-small" busy={busy === "def" + a.id} onClick={() => run("def" + a.id, () => api.setDefaultAddress(a.id))}>
                    Make default
                  </Button>
                )}
                <button className="icon-btn" aria-label={`Edit ${a.label}`} onClick={() => edit(a)}>
                  <Icon name="pencil" size={16} />
                </button>
                <button
                  className="icon-btn danger"
                  aria-label={`Delete ${a.label}`}
                  disabled={busy === "del" + a.id}
                  onClick={async () => {
                    await run("del" + a.id, () => api.deleteAddress(a.id));
                    toast.show({ tone: "neutral", title: `${a.label} removed` });
                  }}
                >
                  <Icon name="trash" size={16} />
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
      {!!data?.length && (
        <Button variant="plain" className="btn-small add-address" onClick={() => edit()}>
          <Icon name="plus" size={16} /> Add an address
        </Button>
      )}
      <AddressEditor open={open} initial={editing} onClose={() => setOpen(false)} />
    </div>
  );
}
