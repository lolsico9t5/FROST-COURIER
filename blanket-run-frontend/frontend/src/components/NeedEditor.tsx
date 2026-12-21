import { useState } from "react";
import { api, CATEGORIES, type NeedInput, type NeedPriority, type ShelterNeed } from "../api";
import { useAction } from "../lib/useData";
import { TextField } from "./Field";
import { CATEGORY_ICON, Icon } from "./Icon";
import { MapPicker, reverseGeocode } from "./Map";
import { Sheet } from "./Sheet";
import { useToast } from "./Toast";
import { Button, Segmented, Stepper } from "./ui";

export function NeedEditor({ open, need, onClose, withLocation }: { open: boolean; need?: ShelterNeed | null; onClose: () => void; withLocation?: boolean }) {
  const [f, setF] = useState<NeedInput>({ category: "Blankets", quantityNeeded: 10, priority: "MEDIUM" });
  const [k, setK] = useState("");
  const { busy, run } = useAction();
  const toast = useToast();

  const key = (need?.id ?? "new") + open;
  if (open && k !== key) {
    setK(key);
    setF(
      need
        ? { id: need.id, category: need.category, quantityNeeded: need.quantityNeeded, priority: need.priority, locationText: need.locationText ?? "", lat: need.lat, lng: need.lng }
        : { category: "Blankets", quantityNeeded: 10, priority: "MEDIUM", locationText: "", lat: null, lng: null },
    );
  }

  async function save() {
    const n = await run("save", () => api.saveNeed({ ...f, locationText: f.locationText || undefined }));
    if (n) {
      toast.show({ tone: "success", title: need ? "Need updated" : "Need posted", body: need ? undefined : "Donors can see it in Find NGO now." });
      onClose();
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={need ? `Edit ${need.category.toLowerCase()} need` : "Post a need"}
      subtitle={need ? need.shelterName : "Tell donors what your residents need most."}
      footer={
        <>
          <Button variant="gray" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="filled" busy={busy === "save"} onClick={save}>
            {need ? "Save changes" : "Post need"}
          </Button>
        </>
      }
    >
      <div className="form">
        <div className="input-field">
          <span className="label">Item</span>
          <div className="cat-grid" role="radiogroup" aria-label="Item">
            {CATEGORIES.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={f.category === c} className={`cat-option${f.category === c ? " on" : ""}`} onClick={() => setF({ ...f, category: c })}>
                <Icon name={CATEGORY_ICON[c]} size={20} />
                <span>{c}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="input-field">
          <span className="label">How many in total</span>
          <Stepper label={f.category.toLowerCase()} value={f.quantityNeeded} min={need ? Math.max(1, need.quantityFulfilled) : 1} max={1000} onChange={(v) => setF({ ...f, quantityNeeded: v })} />
          {need && need.quantityFulfilled > 0 && <span className="input-hint">{need.quantityFulfilled} already received.</span>}
        </div>
        <div className="input-field">
          <span className="label">Priority</span>
          <Segmented<NeedPriority>
            label="Priority"
            value={f.priority}
            onChange={(v) => setF({ ...f, priority: v })}
            options={[
              { value: "HIGH", label: "High" },
              { value: "MEDIUM", label: "Medium" },
              { value: "LOW", label: "Low" },
            ]}
          />
          <span className="input-hint">High priority needs show first in Find NGO, with an urgent mark.</span>
        </div>
        {withLocation && (
          <>
            <TextField label="Where to deliver" value={f.locationText ?? ""} onChange={(e) => setF({ ...f, locationText: e.target.value })} hint="Shown to donors and volunteers." />
            <MapPicker
              lat={f.lat}
              lng={f.lng}
              height={200}
              onChange={async (lat, lng) => {
                setF((x) => ({ ...x, lat, lng }));
                const g = await reverseGeocode(lat, lng);
                if (g?.line) setF((x) => ({ ...x, locationText: x.locationText || [g.line, g.city].filter(Boolean).join(", ") }));
              }}
            />
          </>
        )}
      </div>
    </Sheet>
  );
}
