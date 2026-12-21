import { useEffect, useState } from "react";
import { api } from "../api";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { Button, Spinner } from "./ui";

export function ProofViewer({ proofKey, who, onClose }: { proofKey: string | null; who?: string; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setUrl(null);
    setFailed(false);
    if (!proofKey) return;
    api
      .proofUrl(proofKey)
      .then(setUrl)
      .catch(() => setFailed(true));
  }, [proofKey]);

  const name = proofKey?.split("/").pop()?.replace(/^\d+-/, "") ?? "";
  const isPdf = /\.pdf$/i.test(name) || url?.startsWith("data:application/pdf");

  return (
    <Sheet
      open={!!proofKey}
      onClose={onClose}
      title="Verification document"
      subtitle={who ? `${who} · ${name}` : name}
      footer={
        url && (
          <a className="btn btn-gray" href={url} download={name} target="_blank" rel="noreferrer">
            <Icon name="download" size={16} /> Download
          </a>
        )
      }
    >
      <div className="proof-frame">
        {failed ? (
          <p className="muted">We couldn't open this file. It may have been removed.</p>
        ) : !url ? (
          <Spinner />
        ) : isPdf ? (
          <iframe title="Proof document" src={url} />
        ) : (
          <img src={url} alt={`Verification document for ${who ?? "this account"}`} />
        )}
      </div>
    </Sheet>
  );
}

export function ProofButton({ proofKey, onOpen }: { proofKey?: string | null; onOpen: () => void }) {
  if (!proofKey) return <span className="muted small-text">None yet</span>;
  return (
    <Button variant="tinted" className="btn-small" onClick={onOpen}>
      <Icon name="eye" size={15} /> View
    </Button>
  );
}
