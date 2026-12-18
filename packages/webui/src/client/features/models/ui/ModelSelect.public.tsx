// A model as a form control.
//
// The composer's picker is a two-state popup: the model in use with its
// thinking scale, and — one step in — the catalogue grouped by provider. A form
// only ever needs the second state, so this component is that page behind a
// field-shaped trigger: the same `WebuiModelListPanel` the composer steps into,
// with no second copy of the grouping, the ticks or the row order.
//
// It names a model as a string, because that is what the definitions and the
// scheduled tasks store. The string is always `providerId/modelId`: that is the
// only form the runtime accepts for a session model, a scheduled task's model
// and an agent definition's model, and one writer for it means a form cannot
// disagree with the picker it renders. A value the catalogue does not contain
// is still shown, verbatim: the runtime may offer a model this client has not
// listed, and hiding the stored name would look like an empty field.
//
// `defaultLabel` is the row that clears the choice, and it is what makes the
// field optional. Without it the form has to be given a model, and the list has
// no way back to "the default model".

import { useCallback, useId, useMemo, useState, type ReactElement } from "react";

import { useWebuiModelsWorkflowsState } from "../../../bindings/use-query-state.js";
import { useWebuiAccountWorkflowsState } from "../../account/bindings/use-account-workflows.public.js";
import { WebuiIconChevronDown } from "../../../shell/icons.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiDropdown } from "../../../ui/Dropdown.js";
import type { FieldControlProps } from "../../../ui/field.js";
import type { WebuiModelEntry } from "../../../../shared/contracts/models.js";
import {
  groupModelsByProvider,
  groupModelsForPicker,
  hasWebuiModelSourceMetadata,
} from "../projection/model-picker-rows.js";
import {
  webuiModelSourceOf,
  type WebuiModelSource,
} from "../contracts/model-source.js";
import { webuiModelChipLabel } from "../contracts/model-selection.js";
import { WebuiModelCatalogue } from "./ModelCatalogue.js";

/** The stored form of a model: `providerId/modelId`. */
function qualifiedModelValue(model: WebuiModelEntry): string {
  return `${model.providerId}/${model.modelId}`;
}

export interface WebuiModelSelectChoice {
  readonly value: string;
  readonly modelSource?: WebuiModelSource;
}

export interface WebuiModelSelectProps extends Partial<FieldControlProps> {
  /** The stored model name, or `""` for "the default model". */
  readonly value: string;
  /**
   * Optional canonical `providerId/modelId` when `value` is a richer persisted
   * representation (e.g. the encoded scheduled-task model with parameters) that
   * should still match and display the catalogue row it names.
   */
  readonly modelKey?: string;
  readonly onChange: (value: string) => void;
  /**
   * The stored payment source, when the caller persists it beside the model.
   * Required to distinguish same-named rows offered by different accounts.
   */
  readonly modelSource?: WebuiModelSource;
  /**
   * Offer the source-aware catalogue groups instead of one provider group per
   * provider. With this on, a selection also carries the concrete source it came
   * from; a background task that must pin an account persists the account ref.
   */
  readonly sourceAware?: boolean;
  /** Called with both the model string and the chosen source (when known). */
  readonly onChangeModel?: (choice: WebuiModelSelectChoice) => void;
  /** Shown when nothing is chosen. */
  readonly placeholder?: string;
  /** The row that clears the choice. Omitted, the choice is required. */
  readonly defaultLabel?: string;
  /** Matches the inputs around it: `regular` is the default field height. */
  readonly controlSize?: "regular" | "dense";
  readonly disabled?: boolean;
  readonly testId?: string;
  /** Extra attributes for a surface that marks its own fields, e.g. a form's test hook. */
  readonly dataAttributes?: Readonly<Record<string, string>>;
}

function sameModelSource(left: WebuiModelSource, right: WebuiModelSource): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind !== "pinned" || right.kind !== "pinned") return true;
  return left.accountRef === right.accountRef;
}

export function WebuiModelSelect({
  value,
  modelKey,
  onChange,
  modelSource,
  sourceAware = false,
  onChangeModel,
  placeholder = "选择模型",
  defaultLabel,
  controlSize = "regular",
  disabled = false,
  testId,
  dataAttributes,
  id,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  "aria-required": ariaRequired,
}: WebuiModelSelectProps): ReactElement {
  const catalogue = useWebuiModelsWorkflowsState().models;
  const accountState = useWebuiAccountWorkflowsState();
  const [open, setOpen] = useState(false);
  const [folderProviderId, setFolderProviderId] = useState<string | undefined>(undefined);
  const [sourceOpen, setSourceOpen] = useState(false);
  const instanceId = useId();
  const layerId = useMemo(() => `model-select-${instanceId.replace(/[^a-zA-Z0-9_-]/gu, "")}`, [instanceId]);
  const directorySnapshot = accountState.directory.snapshot;
  const accounts = useMemo(
    () =>
      (directorySnapshot?.accounts ?? []).map((account) => ({
        accountRef: account.accountRef,
        displayName: account.displayName,
        ...(account.avatarUrl === undefined ? {} : { avatarUrl: account.avatarUrl }),
      })),
    [directorySnapshot],
  );
  const activeAccountRef = directorySnapshot?.activeRef;
  const activeAccountLabel = accounts.find((account) => account.accountRef === activeAccountRef)?.displayName;
  const accountLabelFor = useCallback(
    (accountRef: string): string | undefined =>
      accounts.find((account) => account.accountRef === accountRef)?.displayName?.trim(),
    [accounts],
  );

  // A model the catalogue marks disabled is not offered for a new selection:
  // the composer hides it for the same reason, and a form that lists it would
  // let a task be created against something the runtime refuses to run.
  //
  // A form without a source contract only stores `providerId/modelId`, which
  // cannot carry an account binding; a pinned row would lose its account when
  // saved, so it is not offered there. A source-aware caller persists the chosen
  // source beside the string and may offer those rows. It excludes the
  // follow-active policy rows because a background task whose paying account can
  // change is not a fixed-source task.
  const enabledModels = useMemo(
    () => (catalogue.value ?? []).filter((model) => model.enabled !== false),
    [catalogue.value],
  );
  const sourceMetadataPresent = useMemo(
    () => hasWebuiModelSourceMetadata(enabledModels),
    [enabledModels],
  );
  const models = useMemo(() => {
    if (!sourceAware) {
      return enabledModels.filter((model) => webuiModelSourceOf(model).kind !== "pinned");
    }
    if (!sourceMetadataPresent) return enabledModels;
    return enabledModels.filter((model) => webuiModelSourceOf(model).kind !== "follow-active");
  }, [enabledModels, sourceAware, sourceMetadataPresent]);
  const groups = useMemo(
    () =>
      sourceAware
        ? groupModelsForPicker(models, {
            ...(activeAccountRef === undefined ? {} : { activeAccountRef }),
            ...(activeAccountLabel === undefined ? {} : { activeAccountLabel }),
            ...(accounts.length === 0 ? {} : { accounts }),
            includeFollowActiveAction: false,
          })
        : groupModelsByProvider(models),
    [accounts, activeAccountLabel, activeAccountRef, models, sourceAware],
  );
  const valueCandidates = useMemo(() => {
    const lookup = modelKey ?? value;
    return models.filter(
      (model) =>
        qualifiedModelValue(model) === lookup ||
        // A catalogue row is still matched by its own id, so a stored bare name
        // or a foreign value from another client is shown rather than looking
        // like an empty field.
        model.modelId === lookup,
    );
  }, [modelKey, models, value]);
  const selected = useMemo(() => {
    if (!sourceAware) return valueCandidates[0];
    if (modelSource === undefined) return undefined;
    return valueCandidates.find((model) =>
      sameModelSource(webuiModelSourceOf(model), modelSource),
    );
  }, [modelSource, sourceAware, valueCandidates]);
  const triggerLabel = selected
    ? sourceAware
      ? webuiModelChipLabel(selected, accountLabelFor) ?? selected.displayName ?? selected.modelId
      : selected.displayName ?? selected.modelId
    : sourceAware && value && modelSource?.kind === "pinned"
      ? `${modelKey ?? value} · ${accountLabelFor(modelSource.accountRef) ?? modelSource.accountRef}`
      : value || placeholder;
  const choiceSource = useCallback(
    (model: WebuiModelEntry): WebuiModelSource | undefined => {
      if (!sourceAware) return undefined;
      const derived = webuiModelSourceOf(model);
      if (derived.kind === "pinned" || derived.kind === "provider-owned") return derived;
      // A legacy catalogue without source metadata is still usable in
      // multi-account mode when the directory names the active account: a
      // chosen official row becomes a concrete pin instead of an unconfirmed
      // follow policy.
      if (activeAccountRef) return { kind: "pinned", accountRef: activeAccountRef };
      return undefined;
    },
    [activeAccountRef, sourceAware],
  );
  const commitChoice = useCallback(
    (nextValue: string, nextSource?: WebuiModelSource) => {
      if (onChangeModel) {
        onChangeModel({
          value: nextValue,
          ...(nextSource === undefined ? {} : { modelSource: nextSource }),
        });
      } else {
        onChange(nextValue);
      }
      setOpen(false);
    },
    [onChange, onChangeModel],
  );
  return (
    <div className="webui-model-select" data-testid={testId} {...dataAttributes}>
      <WebuiDropdown
        open={open}
        onOpen={() => {
          setFolderProviderId(undefined);
          setSourceOpen(false);
          setOpen(true);
        }}
        onClose={() => setOpen(false)}
        // Managed (ADR 0028 § Overlay coordination): the field is used inside a
        // dialog, and an unmanaged popup would let the dialog answer the same
        // Escape as the list and close under it.
        managed
        managedLayerId={layerId}
        onManagedRoute={(route, event) => {
          if (route !== "request-close") return;
          if (event?.kind === "escape" && sourceOpen) {
            setSourceOpen(false);
            return;
          }
          if (event?.kind === "escape" && folderProviderId !== undefined) {
            setFolderProviderId(undefined);
            return;
          }
          setOpen(false);
        }}
        role="dialog"
        labelledBy={id ?? instanceId}
        side="bottom"
        align="start"
        offset={4}
        collision="flip"
        wrapperClassName="webui-model-select-field"
        className="webui-model-menu"
        popupDataAttributes={{
          "data-webui-model-menu": "true",
          "data-webui-model-menu-kind": "models",
          "data-webui-model-select-popup": "true",
        }}
        trigger={(triggerProps) => (
          <WebuiButton
            variant="plain"
            size="regular"
            {...triggerProps}
            id={id ?? instanceId}
            className={`webui-model-select-trigger${controlSize === "dense" ? " webui-model-select-trigger--dense" : ""}`}
            aria-label={id === undefined ? placeholder : undefined}
            aria-describedby={ariaDescribedBy}
            aria-invalid={ariaInvalid}
            aria-required={ariaRequired}
            disabled={disabled}
          >
            <span
              className={`webui-model-select-label${selected ? "" : " webui-model-select-label--placeholder"}`}
            >
              {triggerLabel}
            </span>
            <WebuiIconChevronDown className="webui-model-select-chevron" />
          </WebuiButton>
        )}
      >
        <div className="webui-model-popup" data-webui-model-popup="true">
          <WebuiModelCatalogue
            groups={groups}
            selected={selected}
            onSelect={(model) => {
              commitChoice(qualifiedModelValue(model), choiceSource(model));
            }}
            sourceContext={{
              ...(activeAccountRef === undefined ? {} : { activeAccountRef }),
              ...(activeAccountLabel === undefined ? {} : { activeAccountLabel }),
              ...(accounts.length === 0 ? {} : { accounts }),
            }}
            folderProviderId={folderProviderId}
            onFolderProviderIdChange={setFolderProviderId}
            sourceOpen={sourceOpen}
            onSourceOpenChange={setSourceOpen}
            onClose={() => setOpen(false)}
            {...(defaultLabel
              ? {
                  defaultOption: {
                    label: defaultLabel,
                    active: value === "",
                    onSelect: () => {
                      commitChoice("");
                    },
                  },
                }
              : {})}
          />
        </div>
      </WebuiDropdown>
    </div>
  );
}
