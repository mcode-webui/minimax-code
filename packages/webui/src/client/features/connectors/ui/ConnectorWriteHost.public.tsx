// The host for the Connector write side's two browser effects:
//
//  1. Opening the cloud-issued `authorization_url` once. The URL comes from the
//     server (which built the OAuth completion return URL itself); the browser
//     never composes a cloud address.
//  2. The credential form for a provider that needs one. Field descriptions
//     come from the detail read; typed values live only in the form's local
//     state and are passed as arguments to `submitCredentials`, never stored in
//     the owner's snapshot.

import { useEffect, useRef, useState, type ReactElement } from "react";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiDialog } from "../../../ui/dialog.js";
import { FeedbackError } from "../../../ui/feedback.js";
import { WebuiField, WebuiTextInput } from "../../../ui/field.js";
import {
  useWebuiConnectorWorkflows,
  useWebuiConnectorWorkflowsState,
} from "../bindings/use-connectors.public.js";

export function WebuiConnectorWriteHost(): ReactElement | null {
  const workflows = useWebuiConnectorWorkflows();
  const snapshot = useWebuiConnectorWorkflowsState();
  const { dom } = useWebuiBrowserCapabilities();
  const portalTarget = dom.portalTarget();
  const write = snapshot.write;
  const openedUrl = useRef<string | undefined>(undefined);

  useEffect(() => {
    const url = write.authorizationUrl;
    if (!url || openedUrl.current === url) return;
    openedUrl.current = url;
    window.open(url, "_blank", "noopener,noreferrer");
  }, [write.authorizationUrl]);

  const credential = write.credential;
  if ((write.state !== "credential" && write.state !== "connecting") || !credential) return null;
  return (
    <CredentialDialog
      key={`${credential.provider}:${write.clientRequestId ?? ""}`}
      provider={credential.provider}
      appDisplayName={credential.appDisplayName}
      fields={credential.fields}
      clientRequestId={write.clientRequestId ?? ""}
      portalTarget={portalTarget}
      submitting={write.state === "connecting"}
      error={write.error}
      onSubmit={(credentials) => {
        void workflows?.submitCredentials({
          provider: credential.provider,
          clientRequestId: write.clientRequestId ?? "",
          credentials,
        });
      }}
      onClose={() => workflows?.clearWrite()}
    />
  );
}

function CredentialDialog({
  provider,
  appDisplayName,
  fields,
  portalTarget,
  submitting,
  error,
  onSubmit,
  onClose,
}: {
  readonly provider: string;
  readonly appDisplayName: string;
  readonly fields: readonly {
    readonly name: string;
    readonly label?: string;
    readonly type?: string;
    readonly required?: boolean;
    readonly placeholder?: string;
  }[];
  readonly clientRequestId: string;
  readonly portalTarget: HTMLElement | null;
  readonly submitting: boolean;
  readonly error?: string;
  readonly onSubmit: (
    credentials: readonly { readonly name: string; readonly value: string }[],
  ) => void;
  readonly onClose: () => void;
}): ReactElement {
  const [values, setValues] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const submit = (): void => {
    const missing: Record<string, string> = {};
    for (const field of fields) {
      if (field.required && !(values[field.name] ?? "").trim()) {
        missing[field.name] = `请填写 ${field.label ?? field.name}`;
      }
    }
    if (Object.keys(missing).length > 0) {
      setFieldErrors(missing);
      return;
    }
    setFieldErrors({});
    onSubmit(fields.map((field) => ({ name: field.name, value: values[field.name] ?? "" })));
  };
  return (
    <WebuiDialog
      id="connector-credential-dialog"
      testId="connector-credential-dialog"
      portalTarget={portalTarget}
      open
      width="standard"
      dismissOnEscape
      onClose={onClose}
      title={`${appDisplayName} 连接凭据`}
      description={`连接器标识：${provider}`}
      footer={
        <div className="webui-dialog-actions">
          <WebuiButton variant="secondary" onClick={onClose}>
            取消
          </WebuiButton>
          <WebuiButton variant="primary" onClick={submit} disabled={submitting}>
            提交连接
          </WebuiButton>
        </div>
      }
    >
      {fields.length === 0 ? (
        <p className="webui-connector-detail-note" data-testid="connector-credential-empty">
          该应用需要凭据，但云端没有提供字段定义。
        </p>
      ) : (
        <div className="webui-connector-credential-form">
          {fields.map((field) => (
            <WebuiField
              key={field.name}
              label={field.label ?? field.name}
              required={field.required === true}
              {...(fieldErrors[field.name] ? { error: fieldErrors[field.name] } : {})}
              control={(props) => (
                <WebuiTextInput
                  {...props}
                  type={field.type === "password" ? "password" : "text"}
                  name={field.name}
                  data-testid={`connector-credential-field-${field.name}`}
                  autoComplete="off"
                  placeholder={field.placeholder}
                  value={values[field.name] ?? ""}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setValues((current) => ({ ...current, [field.name]: value }));
                    setFieldErrors((current) => {
                      if (!current[field.name]) return current;
                      const next = { ...current };
                      delete next[field.name];
                      return next;
                    });
                  }}
                />
              )}
            />
          ))}
        </div>
      )}
      {error ? (
        <FeedbackError testId="connector-credential-error" message={error} />
      ) : null}
    </WebuiDialog>
  );
}
