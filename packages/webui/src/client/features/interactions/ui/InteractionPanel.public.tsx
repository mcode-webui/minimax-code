// WebuiInteractionPanel — the per-session permission and questionnaire UI.

import { useEffect, useState, type ReactElement } from "react";
import { IconChevronRight } from "@tabler/icons-react";
import {
  buildWebuiQuestionnaireAnswers,
  optionIdsForStep,
  sortWebuiQuestionnaireOptions,
  toggleWebuiQuestionnaireOption,
} from "../projection/questionnaire-state.js";
import { WebuiPlanSurface } from "./PlanModeCards.js";
import { WebuiPluginPreparationCard } from "./PluginPreparationCard.js";
import type { WebuiPluginPreparationReadiness } from "../../../../shared/contracts/interactions.js";
import { useWebuiToastError } from "../../../ui/toast.js";
import type {
  WebuiPendingPermission,
  WebuiQuestionnaireAnswer,
  WebuiQuestionnaireRequest,
} from "../../../../shared/contracts/interactions.js";
import { WebuiButton, WebuiIconButton } from "../../../ui/button.js";
import { WebuiCheckbox, WebuiFieldError, WebuiRadio, WebuiRequiredMark, WebuiTextInput, useWebuiFormValidation } from "../../../ui/field.js";
import { WebuiInline, WebuiStack } from "../../../ui/layout-primitives.js";
import { WebuiCard } from "../../../ui/card.js";

export function WebuiInteractionPanel({
  sessionId,
  permissions,
  questionnaire,
  onPermission,
  onQuestionnaire,
  onDismiss,
  interactionError,
  onOpenPluginManagement,
  onDismissPluginRecommendation,
  onCheckPluginReadiness,
  onInstallPlugin,
  onEnablePlugin,
  onConnectPluginApp,
}: {
  readonly sessionId: string;
  readonly permissions: readonly WebuiPendingPermission[];
  readonly questionnaire?: WebuiQuestionnaireRequest;
  readonly onPermission: (
    request: WebuiPendingPermission,
    decision: "allowOnce" | "allowAlways" | "deny",
  ) => Promise<void>;
  readonly onQuestionnaire: (
    request: WebuiQuestionnaireRequest,
    answers: readonly WebuiQuestionnaireAnswer[],
  ) => Promise<void>;
  readonly onDismiss: (request: WebuiQuestionnaireRequest) => Promise<void>;
  readonly interactionError?: string;
  readonly onOpenPluginManagement?: (area: "plugins" | "skills") => void;
  readonly onDismissPluginRecommendation?: (pluginName: string) => Promise<void>;
  readonly onCheckPluginReadiness?: (
    pluginName: string,
    requiredApps?: readonly string[],
  ) => Promise<WebuiPluginPreparationReadiness>;
  readonly onInstallPlugin?: (pluginName: string) => Promise<void>;
  readonly onEnablePlugin?: (pluginName: string) => Promise<void>;
  readonly onConnectPluginApp?: (
    pluginName: string,
    requiredApps?: readonly string[],
  ) => Promise<WebuiPluginPreparationReadiness>;
}): ReactElement {
  const [selections, setSelections] = useState<
    Readonly<Record<string, readonly string[]>>
  >({});
  const [otherSelections, setOtherSelections] = useState<
    Readonly<Record<string, boolean>>
  >({});
  const [otherTexts, setOtherTexts] = useState<Readonly<Record<string, string>>>(
    {},
  );
  const [submitting, setSubmitting] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  const { errors: fieldErrors, validateRequired, clearFieldError } = useWebuiFormValidation();
  // The expiry countdown is the GOAL flow's auto-reply window, not a property
  // of questionnaires in general: the runtime's
  // `QuestionnaireAutoReplyScheduler` fires only for `purpose === 'goal'`
  // (`QuestionnairePurpose.Goal === 1` on this wire), applying each step's
  // recommended option. An ordinary questionnaire that happens to carry
  // `expiresAt` gets no runtime reply, so showing it a countdown would be a
  // promise nothing keeps — the TUI gates the same way
  // (`goalAutoReplyDeadline` in `questionnaire-picker.ts`). The `typeof` and
  // `isFinite` pair is that function's guard: without it a null or NaN
  // `expiresAt` lands on `Math.max(0, ...)` and the countdown renders
  // "time is up" for a value that never was a deadline.
  const goalAutoReplyWindow =
    questionnaire?.purpose === 1 &&
    typeof questionnaire.expiresAt === "number" &&
    Number.isFinite(questionnaire.expiresAt);
  const [remainingSeconds, setRemainingSeconds] = useState<number | undefined>(() =>
    goalAutoReplyWindow
      ? Math.max(0, Math.ceil((questionnaire!.expiresAt! - Date.now()) / 1000))
      : undefined,
  );
  useEffect(() => {
    setSelections({});
    setOtherSelections({});
    setOtherTexts({});
    setCurrentStep(0);
    validateRequired([]);
  }, [questionnaire?.id, validateRequired]);
  useEffect(() => {
    if (!goalAutoReplyWindow) {
      setRemainingSeconds(undefined);
      return undefined;
    }
    const update = () => setRemainingSeconds(Math.max(0, Math.ceil((questionnaire!.expiresAt! - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 1_000);
    return () => window.clearInterval(timer);
    // `id` rides along so replacing one goal questionnaire with another at the
    // same deadline re-derives the window instead of leaving the old interval
    // comparing against a deadline that no longer exists.
  }, [questionnaire?.id, questionnaire?.purpose, questionnaire?.expiresAt]);
  /* The answer that failed is an event, not a state: it is said once, and the
   * panel keeps the step the person is on. */
  useWebuiToastError(
    interactionError ? `Unable to answer interaction: ${interactionError}` : undefined,
    { testId: "questionnaire-error" },
  );
  const visiblePermissions = permissions.filter(
    (permission) => permission.sessionId === sessionId,
  );
  const activeStep = questionnaire?.steps[currentStep];
  const requiredFields = (questionnaire?.steps ?? []).map((step) => {
    const selectedOther = otherSelections[step.id] === true;
    const value = selectedOther
      ? otherTexts[step.id] ?? ""
      : optionIdsForStep(selections, step.id).length > 0 ? "selected" : "";
    return {
      name: step.id,
      label: step.question,
      value,
      required: step.required,
      message: selectedOther ? "请输入自定义回答。" : "请选择一个选项。",
    };
  });
  /**
   * Whether the step on screen can be left.
   *
   * 下一步 says so on the control as well as at the press: a step whose required
   * answer is missing disables it, so the person is not offered a button whose
   * only answer is an error under the field they just left.
   */
  const activeStepField = requiredFields.find((field) => field.name === activeStep?.id);
  const stepAnswered =
    activeStepField === undefined || !activeStepField.required || activeStepField.value.trim().length > 0;
  return (
    <WebuiStack
      gap="medium"
      className="mt-3 w-full"
      data-webui-interactions={sessionId}
      data-webui-composer-replaced={
        // `presentation` is optional on the wire: the runtime's own event
        // normaliser defaults `replaceComposer` to true when it is absent, so
        // an absent block means "replace", not "unknown".
        questionnaire &&
        (questionnaire.presentation?.replaceComposer ?? true)
          ? "true"
          : "false"
      }
    >
      {visiblePermissions.map((permission) => (
        <WebuiCard
          as="article"
          key={permission.requestId}
          className="flex flex-col gap-2 p-spacing_16"
          data-webui-permission-request={permission.requestId}
          aria-label="Permission request"
        >
          <strong>Permission required</strong>
          <span className="text-text_default_secondary text-size_14">
            {permission.toolName}: {permission.reason}
          </span>
          {/* A PTC child call already carries the program description in its
           *  toolDescription (`PTC: …`), so prefer the structured parent field
           *  and add the prefix once instead of printing both. */}
          {permission.parentToolDescription ? (
            <span
              className="text-text_default_secondary text-size_12"
              data-webui-permission-parent="true"
            >
              {`PTC: ${permission.parentToolDescription}`}
            </span>
          ) : permission.toolDescription ? (
            <span className="text-text_default_secondary text-size_12">
              {permission.toolDescription}
            </span>
          ) : null}
          <WebuiInline gap="small" wrap>
            <WebuiButton variant="accent" size="action"
              onClick={() => void onPermission(permission, "allowOnce")}
            >
              Allow once
            </WebuiButton>
            {permission.allowAlwaysSupported ? (
              <WebuiButton variant="grouped" size="pill"
                onClick={() => void onPermission(permission, "allowAlways")}
              >
                Always allow
              </WebuiButton>
            ) : null}
            <WebuiButton variant="grouped" size="pill"
              onClick={() => void onPermission(permission, "deny")}
            >
              Deny
            </WebuiButton>
          </WebuiInline>
        </WebuiCard>
      ))}
      {/* Plan mode arrives on the same questionnaire channel. Only the DECISION
          belongs here — the plan file card is a message in the transcript,
          anchored to the turn that wrote it.
          This surface takes the composer's place while the request is open
          (`presentation.replaceComposer`, the runtime's default for every
          questionnaire), which is what the attribute below switches the CSS to. */}
      {questionnaire?.mode === "plan" ? (
        <div
          className="webui-plan-surface"
          data-testid="plan-surface"
          data-webui-plan-request={questionnaire.id}
        >
          <WebuiPlanSurface
            request={questionnaire}
            chrome={{ busy: submitting, error: interactionError }}
            onAnswers={(answers) => {
              setSubmitting(true);
              void onQuestionnaire(questionnaire, answers).finally(() =>
                setSubmitting(false),
              );
            }}
          />
        </div>
      ) : null}
      {questionnaire?.mode === "plugin-preparation" &&
      questionnaire.modePayload?.pluginPreparation ? (
        <WebuiPluginPreparationCard
          request={questionnaire}
          onReady={async () => {
            setSubmitting(true);
            try {
              await onQuestionnaire(questionnaire, [
                {
                  stepId: questionnaire.steps[0]?.id ?? "plugin-preparation",
                  selectedOptionIds: ["ready"],
                },
              ]);
            } finally {
              setSubmitting(false);
            }
          }}
          onDismiss={() => onDismiss(questionnaire)}
          {...(onOpenPluginManagement
            ? { onOpenPlugins: () => onOpenPluginManagement("plugins") }
            : {})}
          {...(onDismissPluginRecommendation
            ? { onDismissPlugin: onDismissPluginRecommendation }
            : {})}
          {...(onCheckPluginReadiness
            ? { onCheckReadiness: onCheckPluginReadiness }
            : {})}
          {...(onInstallPlugin ? { onInstallPlugin } : {})}
          {...(onEnablePlugin ? { onEnablePlugin } : {})}
          {...(onConnectPluginApp ? { onConnectPluginApp } : {})}
        />
      ) : null}
      {questionnaire &&
      questionnaire.mode !== "plan" &&
      questionnaire.mode !== "plugin-preparation" ? (
        <WebuiCard
          as="article"
          className="flex max-h-[60vh] flex-col gap-3 overflow-hidden rounded-[20px] border-[0.5px] border-border_default bg-bg_grouped_secondary_elevated p-spacing_16"
          data-testid="questionnaire-composer"
          data-webui-questionnaire-request={questionnaire.id}
          aria-label={questionnaire.title ?? "Questionnaire"}
        >
          <div className="webui-questionnaire-content">
          <header className="webui-questionnaire-header">
            <strong
              className="text-size_16"
              data-webui-questionnaire-title="true"
            >
              {questionnaire.title ??
                questionnaire.steps[0]?.question ??
                "Questionnaire"}
            </strong>
            <WebuiIconButton
              tone="bare"
              size="compact"
              label="关闭问卷"
              data-webui-dismiss-questionnaire="true"
              data-testid="questionnaire-close"
              disabled={submitting}
              onClick={() => {
                setSubmitting(true);
                void onDismiss(questionnaire).finally(() =>
                  setSubmitting(false),
                );
              }}
            >
              ×
            </WebuiIconButton>
          {/* `presentation` is optional at the reader: the wire type marks it
           * required, but the runtime's view builder materialises it with a
           * spread (`{...request.presentation}`), which yields `{}` — not a
           * defaulted block — for a payload that never had one. Every
           * producer-side normaliser defaults these three fields to true
           * (`DEFAULT_PRESENTATION` in local-runtime, the TUI's
           * event-normalizer), so `?? true` here is the same convention the
           * `replaceComposer` read two siblings up already follows. The bare
           * reads used to throw for a multi-step request with no presentation
           * block — the render died before the boundary existed. */}
          {questionnaire.steps.length > 1 && (questionnaire.presentation?.showProgress ?? true) ? (
              <span className="webui-questionnaire-progress" data-testid="questionnaire-progress" aria-label={`${currentStep + 1}/${questionnaire.steps.length}`}>
                <WebuiIconButton tone="bare" size="compact" label="上一步" data-testid="questionnaire-progress-prev" onClick={() => setCurrentStep((value) => Math.max(0, value - 1))} disabled={submitting || !(questionnaire.presentation?.allowBackNavigation ?? true) || currentStep === 0}>‹</WebuiIconButton>
                <span>{currentStep + 1}/{questionnaire.steps.length}</span>
                <WebuiIconButton tone="bare" size="compact" label="下一步" data-testid="questionnaire-progress-next" onClick={() => setCurrentStep((value) => Math.min(questionnaire.steps.length - 1, value + 1))} disabled={submitting || currentStep >= questionnaire.steps.length - 1}><IconChevronRight aria-hidden="true" size={16} stroke={1.7} /></WebuiIconButton>
              </span>
            ) : null}
          </header>
          <p
            className="webui-questionnaire-sub"
            data-webui-questionnaire-waiting="true"
          >
            智能体需要你的回答
          </p>
          {remainingSeconds !== undefined ? (
            <span
              className="webui-questionnaire-countdown"
              data-testid="questionnaire-auto-reply-countdown"
              title={remainingSeconds > 0 ? `将在 ${remainingSeconds} 秒后自动采用推荐选项` : "已到期，正在采用推荐选项"}
            >
              {remainingSeconds > 0
                ? `⏱ ${remainingSeconds}s`
                // The runtime's scheduler owns the actual reply (and a manual
                // answer beats it via its CAS arbitration), so zero is a
                // "hold on" state, not an error — the TUI shows the same
                // "Time is up · applying the recommended option…" beat.
                : "⏱ 时间到 · 正在采用推荐选项…"}
            </span>
          ) : null}
          <div data-testid="questionnaire-composer-body">
          {questionnaire.steps.slice(currentStep, currentStep + 1).map((step) => {
            const selected = optionIdsForStep(selections, step.id);
            const selectedOther = otherSelections[step.id] === true;
            const multiple =
              step.selectionMode === 1 ||
              (step.selectionMode as unknown) === "multiple";
            return (
              <fieldset key={step.id} className="mb-4" data-testid={`questionnaire-step-${step.id}`} aria-invalid={fieldErrors[step.id] ? true : undefined} aria-describedby={fieldErrors[step.id] ? `webui-questionnaire-${step.id}-error` : undefined}>
                <legend
                  className="text-size_14 font-weight_medium"
                  data-webui-questionnaire-question="true"
                  data-testid={`questionnaire-step-title-${step.id}`}
                >
                  {step.question}{step.required ? <WebuiRequiredMark /> : null}
                </legend>
                {step.description ? (
                  <span className="text-text_default_secondary text-size_12">
                    {step.description}
                  </span>
                ) : null}
                <div
                  className="webui-questionnaire-options"
                  role={multiple ? "group" : "presentation"}
                >
                {multiple ? <span className="webui-questionnaire-multi-hint" data-testid={`questionnaire-multi-hint-${step.id}`}>可多选</span> : null}
                {sortWebuiQuestionnaireOptions(step.options ?? []).map((option, optionIndex) => {
                  const checked = selected.includes(option.id);
                  return (
                    <WebuiInline
                      as="label"
                      key={option.id}
                      className="webui-questionnaire-option"
                      data-selected={checked || undefined}
                      data-webui-questionnaire-option={option.id}
                    >
                      {multiple ? <WebuiCheckbox
                        name={`${questionnaire.id}-${step.id}`}
                        className="sr-only"
                        checked={checked}
                        onChange={() =>
                          {
                            setSelections((current) => ({
                              ...current,
                              [step.id]: toggleWebuiQuestionnaireOption(selected, option.id, multiple),
                            }));
                            clearFieldError(step.id);
                            if (!multiple)
                              setOtherSelections((current) => ({
                                ...current,
                                [step.id]: false,
                              }));
                          }
                        }
                      /> : <WebuiRadio
                        name={`${questionnaire.id}-${step.id}`}
                        className="sr-only"
                        checked={checked}
                        onChange={() => {
                          setSelections((current) => ({ ...current, [step.id]: [option.id] }));
                          setOtherSelections((current) => ({ ...current, [step.id]: false }));
                          clearFieldError(step.id);
                        }}
                      />}
                      <span className="webui-questionnaire-letter" aria-hidden="true">
                        {String.fromCharCode(65 + optionIndex)}
                      </span>
                      <span>
                        {option.label}
                        {/* The TUI appends "(Recommended)" while the goal
                            auto-reply countdown runs, because that is the
                            option the runtime will apply if the reader does
                            nothing — the countdown alone does not say which
                            one it is. */}
                        {option.recommended && remainingSeconds !== undefined ? (
                          <small className="ml-1 text-text_default_secondary" data-testid={`questionnaire-recommended-${option.id}`}>
                            （推荐）
                          </small>
                        ) : null}
                        {option.description ? (
                          <small className="ml-1 text-text_default_secondary">
                            {option.description}
                          </small>
                        ) : null}
                      </span>
                    </WebuiInline>
                  );
                })}
                </div>
                {step.allowOther ? (
                  <WebuiInline
                    as="label"
                    className="webui-questionnaire-other-row"
                    data-selected={selectedOther || undefined}
                    data-webui-questionnaire-other={step.id}
                  >
                    {multiple ? <WebuiCheckbox
                      name={`${questionnaire.id}-${step.id}`}
                      className="sr-only"
                      checked={selectedOther}
                      onChange={() => {
                        const next = !selectedOther;
                        setOtherSelections((current) => ({
                          ...current,
                          [step.id]: next,
                        }));
                        clearFieldError(step.id);
                        if (next && !multiple)
                          setSelections((current) => ({
                            ...current,
                            [step.id]: [],
                          }));
                      }}
                    /> : <WebuiRadio
                      name={`${questionnaire.id}-${step.id}`}
                      className="sr-only"
                      checked={selectedOther}
                      onChange={() => {
                        setOtherSelections((current) => ({ ...current, [step.id]: true }));
                        setSelections((current) => ({ ...current, [step.id]: [] }));
                        clearFieldError(step.id);
                      }}
                    />}
                    <span
                      className="webui-questionnaire-other-toggle"
                      aria-hidden="true"
                    >
                      +
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <WebuiTextInput
                        appearance="bare"
                        className="w-full"
                        value={otherTexts[step.id] ?? ""}
                        placeholder={
                          selectedOther
                            ? step.otherPlaceholder || "在这里输入..."
                            : "自定义回答..."
                        }
                        aria-label={`${step.question} 自定义回答`}
                        required={step.required && selectedOther}
                        readOnly={!selectedOther}
                        onFocus={() => {
                          if (selectedOther) return;
                          setOtherSelections((current) => ({
                            ...current,
                            [step.id]: true,
                          }));
                          setSelections((current) => ({
                            ...current,
                            [step.id]: [],
                          }));
                        }}
                        onChange={(event) => {
                          setOtherTexts((current) => ({
                            ...current,
                            [step.id]: event.target.value,
                          }));
                          clearFieldError(step.id);
                        }}
                      />
                    </span>
                  </WebuiInline>
                ) : null}
                {fieldErrors[step.id] ? <WebuiFieldError id={`webui-questionnaire-${step.id}-error`} message={fieldErrors[step.id]!} /> : null}
              </fieldset>
            );
          })}
          {activeStep && (activeStep.options?.length ?? 0) === 0 && !activeStep.allowOther ? (
            <p className="text-text_default_secondary text-size_12" data-testid="questionnaire-composer-empty">
              当前步骤没有可选项。
            </p>
          ) : null}
          </div>
          </div>
          <WebuiInline gap="small" wrap className="webui-questionnaire-actions">
            {questionnaire.steps.length > 1 && currentStep > 0 ? <WebuiButton variant="grouped" size="pill" disabled={submitting} data-testid="questionnaire-back" onClick={() => setCurrentStep((value) => Math.max(0, value - 1))}>上一步</WebuiButton> : null}
            {questionnaire.steps.length > 1 && currentStep < questionnaire.steps.length - 1 ? <WebuiButton variant="accent" size="action" disabled={submitting || !stepAnswered} data-testid="questionnaire-next" onClick={() => {
              const activeField = requiredFields.find((field) => field.name === activeStep?.id);
              if (!validateRequired(activeField ? [activeField] : [])) return;
              setCurrentStep((value) => Math.min(questionnaire.steps.length - 1, value + 1));
            }}>下一步</WebuiButton> : null}
            <WebuiButton variant="accent" size="action"
              disabled={
                submitting ||
                currentStep < questionnaire.steps.length - 1
              }
              onClick={() => {
                if (!validateRequired(requiredFields)) return;
                setSubmitting(true);
                void onQuestionnaire(
                  questionnaire,
                  buildWebuiQuestionnaireAnswers(
                    questionnaire,
                    selections,
                    otherSelections,
                    otherTexts,
                  ),
                ).finally(() => setSubmitting(false));
              }}
            >
              提交
            </WebuiButton>
            <WebuiButton variant="grouped" size="pill"
              disabled={submitting}
              onClick={() => {
                setSubmitting(true);
                void onDismiss(questionnaire).finally(() =>
                  setSubmitting(false),
                );
              }}
            >
              跳过
            </WebuiButton>
          </WebuiInline>
        </WebuiCard>
      ) : null}
    </WebuiStack>
  );
}
