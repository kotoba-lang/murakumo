// Rollout ontology (AWAI-4154, AWAI-4194): one release and its settings, moved onto the hosts that run a
// Murakumo resident or gateway. rollout-ops.mts is the executor. A row records what was seen, decided or
// done; it approves nothing. No token, key, prompt or answer is stored.
import { defineCreateObjectAction, defineObject } from "@osdk/maker";

const string = { type: "string" } as const;
const boolean = { type: "boolean" } as const;
const timestamp = { type: "timestamp" } as const;

export const serviceState = defineObject({
  apiName: "MurakumoServiceState", displayName: "Murakumo Service State", pluralDisplayName: "Murakumo Service States",
  description: "One resident or gateway process on one host, as the Function host-state read it.",
  primaryKeyPropertyApiName: "stateId", titlePropertyApiName: "stateId",
  properties: {
    stateId: string, hostId: string,
    /** resident | gateway */
    role: string,
    releaseSha256: string, configSha256: string,
    /** JSON: the settings the rollout looks at, never a path to a key or a token. */
    settingsJson: string,
    /** systemd | launchd | none */
    supervisor: string,
    busy: boolean, observedAt: timestamp,
  },
});

export const rolloutRun = defineObject({
  apiName: "RolloutRun", displayName: "Rollout Run", pluralDisplayName: "Rollout Runs",
  description: "One VALIDATE_ONLY or VALIDATE_AND_EXECUTE run of a rollout Action on one host.",
  primaryKeyPropertyApiName: "runId", titlePropertyApiName: "runId",
  properties: {
    runId: string, hostId: string,
    /** roll-out | roll-back */
    actionName: string,
    /** VALIDATE_ONLY | VALIDATE_AND_EXECUTE */
    mode: string,
    /** allow | nothing-to-do | blocked */
    decision: string,
    /** JSON: why it is blocked. */
    reasons: string,
    releaseSha256: string, receiptDigest: string, resultJson: string, requiresOwner: boolean, at: timestamp,
  },
});

export const rolloutHumanStep = defineObject({
  apiName: "RolloutHumanStep", displayName: "Rollout Human Step", pluralDisplayName: "Rollout Human Steps",
  description: "The one thing the owner does by hand, and the signal that shows it is done.",
  primaryKeyPropertyApiName: "stepId", titlePropertyApiName: "instruction",
  properties: { stepId: string, instruction: string, precondition: string, completionSignal: string, doNotUntil: string, state: string },
});

export const recordServiceState = defineCreateObjectAction({ objectType: serviceState, apiName: "record-murakumo-service-state", displayName: "Record Murakumo service state" });
export const recordRolloutRun = defineCreateObjectAction({ objectType: rolloutRun, apiName: "record-rollout-run", displayName: "Record rollout run" });
export const recordRolloutHumanStep = defineCreateObjectAction({ objectType: rolloutHumanStep, apiName: "record-rollout-human-step", displayName: "Record rollout human step" });
