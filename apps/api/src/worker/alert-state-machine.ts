export type RuleState = "ok" | "pending" | "firing" | "resolving";
export type EvalStatus = "ok" | "no_data" | "eval_error";
export type Operator = "gt" | "gte" | "lt" | "lte";

export interface AlertRuleEvalInput {
  currentState: RuleState;
  pendingSince: Date | null;
  healthySince: Date | null;
  operator: Operator;
  threshold: number;
  forDurationSeconds: number;
  resolveForDurationSeconds: number;
  now: Date;
  observedValue: number | null;
  queryFailed?: boolean;
}

export interface AlertRuleEvalResult {
  nextState: RuleState;
  pendingSince: Date | null;
  healthySince: Date | null;
  evalStatus: EvalStatus;
  effect: "none" | "open_incident" | "touch_incident" | "resolve_incident";
}

export function isBreached(value: number, operator: Operator, threshold: number): boolean {
  switch (operator) {
    case "gt":
      return value > threshold;
    case "gte":
      return value >= threshold;
    case "lt":
      return value < threshold;
    case "lte":
      return value <= threshold;
  }
}

/**
 * Pure alert evaluation state machine implementing:
 *   ok -> pending -> firing -> resolving -> ok (with hysteresis)
 *   eval_frozen on Prometheus outage or no_data (never auto-resolves open incidents!)
 */
export function evaluateAlertTransition(input: AlertRuleEvalInput): AlertRuleEvalResult {
  if (input.queryFailed) {
    return {
      nextState: input.currentState,
      pendingSince: input.pendingSince,
      healthySince: input.healthySince,
      evalStatus: "eval_error",
      effect: "none",
    };
  }

  if (input.observedValue === null || !Number.isFinite(input.observedValue)) {
    return {
      nextState: input.currentState,
      pendingSince: input.pendingSince,
      healthySince: input.healthySince,
      evalStatus: "no_data",
      effect: "none",
    };
  }

  const breached = isBreached(input.observedValue, input.operator, input.threshold);
  const nowMs = input.now.getTime();

  if (breached) {
    if (input.currentState === "ok") {
      if (input.forDurationSeconds <= 0) {
        return {
          nextState: "firing",
          pendingSince: input.now,
          healthySince: null,
          evalStatus: "ok",
          effect: "open_incident",
        };
      }
      return {
        nextState: "pending",
        pendingSince: input.now,
        healthySince: null,
        evalStatus: "ok",
        effect: "none",
      };
    }

    if (input.currentState === "pending") {
      const pendingStart = input.pendingSince ?? input.now;
      const elapsedSec = (nowMs - pendingStart.getTime()) / 1000;
      if (elapsedSec >= input.forDurationSeconds) {
        return {
          nextState: "firing",
          pendingSince: pendingStart,
          healthySince: null,
          evalStatus: "ok",
          effect: "open_incident",
        };
      }
      return {
        nextState: "pending",
        pendingSince: pendingStart,
        healthySince: null,
        evalStatus: "ok",
        effect: "none",
      };
    }

    // firing or resolving -> remain/return to firing
    return {
      nextState: "firing",
      pendingSince: input.pendingSince,
      healthySince: null,
      evalStatus: "ok",
      effect: "touch_incident",
    };
  }

  // Healthy sample
  if (input.currentState === "ok" || input.currentState === "pending") {
    return {
      nextState: "ok",
      pendingSince: null,
      healthySince: null,
      evalStatus: "ok",
      effect: "none",
    };
  }

  if (input.currentState === "firing") {
    if (input.resolveForDurationSeconds <= 0) {
      return {
        nextState: "ok",
        pendingSince: null,
        healthySince: null,
        evalStatus: "ok",
        effect: "resolve_incident",
      };
    }
    return {
      nextState: "resolving",
      pendingSince: input.pendingSince,
      healthySince: input.now,
      evalStatus: "ok",
      effect: "none",
    };
  }

  // resolving
  const healthyStart = input.healthySince ?? input.now;
  const healthyElapsed = (nowMs - healthyStart.getTime()) / 1000;
  if (healthyElapsed >= input.resolveForDurationSeconds) {
    return {
      nextState: "ok",
      pendingSince: null,
      healthySince: null,
      evalStatus: "ok",
      effect: "resolve_incident",
    };
  }
  return {
    nextState: "resolving",
    pendingSince: input.pendingSince,
    healthySince: healthyStart,
    evalStatus: "ok",
    effect: "none",
  };
}
