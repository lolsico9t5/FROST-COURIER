import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";

interface Wrap {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  className?: string;
}

function Shell({ label, hint, error, className, id, children }: Wrap & { id: string; children: ReactNode }) {
  return (
    <div className={`input-field${error ? " has-error" : ""} ${className ?? ""}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? (
        <span className="input-error" id={`${id}-err`} role="alert">
          {error}
        </span>
      ) : hint ? (
        <span className="input-hint" id={`${id}-hint`}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}

export function TextField({ label, hint, error, className, ...rest }: Wrap & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <Shell label={label} hint={hint} error={error} className={className} id={id}>
      <input id={id} className="input" aria-invalid={!!error} aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined} {...rest} />
    </Shell>
  );
}

export function SelectField({ label, hint, error, className, children, ...rest }: Wrap & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <Shell label={label} hint={hint} error={error} className={className} id={id}>
      <select id={id} className="input select" aria-invalid={!!error} {...rest}>
        {children}
      </select>
    </Shell>
  );
}

export function TextArea({ label, hint, error, className, ...rest }: Wrap & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <Shell label={label} hint={hint} error={error} className={className} id={id}>
      <textarea id={id} className="input textarea" aria-invalid={!!error} {...rest} />
    </Shell>
  );
}
